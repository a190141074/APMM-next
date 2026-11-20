//! 用途：隔离官方原版、临时候选和实际应用目录三种只读来源。
use crate::{
    mod_preview_fingerprint as fingerprint, mod_preview_inventory as inventory,
    mod_preview_library::PreviewLibrary, mod_preview_matching as matching,
    mod_preview_resources as resources, mod_preview_snapshot as disk,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::BTreeSet,
    path::{Component, Path, PathBuf},
};

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum PreviewSource {
    #[default]
    Original,
    Candidate {
        canonical: String,
        hash: String,
    },
    Applied,
}

pub(crate) struct CapturedSource {
    pub library: PreviewLibrary,
    pub index: disk::DiskIndex,
    pub unknown: Vec<String>,
    pub snapshot: Value,
    library_hash: Option<String>,
    directory: Option<PathBuf>,
    candidate: Option<(PathBuf, String)>,
}

/// 功能：读取明确来源，旧的空请求使用随包原版。入参：请求数据。返回：来源。异常：参数无效。
pub(crate) fn parse(value: &Value) -> Result<PreviewSource, String> {
    if value.is_null() {
        return Ok(PreviewSource::Original);
    }
    serde_json::from_value(value.clone()).map_err(|e| format!("预览来源参数无效：{e}"))
}

/// 功能：列出可在官方场景中临时查看的库候选。入参：只读库和官方索引。返回：精确槽位及候选身份。异常：无。
pub(crate) fn candidates(lib: &PreviewLibrary, catalog: &Value) -> Vec<Value> {
    let supported = inventory::supported(catalog, None);
    let mut seen = BTreeSet::new();
    let mut result = Vec::new();
    for entity in [&lib.heroes, &lib.monsters]
        .into_iter()
        .flat_map(|group| group.values())
    {
        for (slot, resource) in entity
            .sections
            .values()
            .flat_map(|section| &section.resources)
        {
            if !supported.contains(slot) {
                continue;
            }
            for file in &resource.files {
                if valid_hash(&file.hash) && seen.insert((slot.clone(), file.hash.clone())) {
                    result.push(json!({"canonical":slot,"hash":file.hash,"name":file.source_name}));
                }
            }
        }
    }
    result.sort_by_key(|row| format!("{}:{}", row["canonical"], row["hash"]));
    result
}

/// 功能：验证库候选的内容摘要格式。入参：摘要。返回：是否合法。异常：无。
fn valid_hash(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
}

/// 功能：只从库记录解析候选文件，阻止相对路径越界。入参：库位置和候选记录。返回：受限文件路径。异常：越界、丢失或扩展名错误。
fn candidate_path(
    library: &Path,
    file: &crate::mod_preview_library::PreviewFile,
) -> Result<PathBuf, String> {
    let vault = library
        .parent()
        .ok_or("库目录无效")?
        .join("vault")
        .canonicalize()
        .map_err(|e| format!("候选库不可读取：{e}"))?;
    if !file.ext.is_empty() && !file.ext.eq_ignore_ascii_case(".png") {
        return Err("临时预览仅接受 PNG 候选".into());
    }
    let relative = if file.rel_path.is_empty() {
        PathBuf::from(format!("{}.png", file.hash))
    } else {
        PathBuf::from(&file.rel_path)
    };
    if relative
        .components()
        .any(|part| !matches!(part, Component::Normal(_)))
    {
        return Err("候选路径越出资源库".into());
    }
    let source = vault.join(relative);
    let real = source
        .canonicalize()
        .map_err(|e| format!("候选文件不可读取：{e}"))?;
    if !real.starts_with(&vault) || !real.is_file() {
        return Err("候选路径越出资源库".into());
    }
    Ok(source)
}

/// 功能：读取一种来源并记录发布前必须复核的身份。入参：来源、库、场景、官方索引和取消检查。返回：只读来源快照。异常：来源、图片、预算或取消错误。
pub(crate) fn capture(
    source: &PreviewSource,
    library: &Path,
    scene: &Value,
    catalog: &Value,
    check: &impl Fn() -> Result<(), String>,
) -> Result<CapturedSource, String> {
    check()?;
    let mut result = CapturedSource {
        library: PreviewLibrary::default(),
        index: Default::default(),
        unknown: Vec::new(),
        snapshot: json!({"sourceKind":"official-local","client":"offline","directoryFingerprint":disk::digest(b"official-local"),"files":[]}),
        library_hash: None,
        directory: None,
        candidate: None,
    };
    if matches!(source, PreviewSource::Original) {
        return Ok(result);
    }
    let (lib, hash) = resources::read_library(library)?;
    let declared = inventory::supported(catalog, Some(scene));
    match source {
        PreviewSource::Candidate { canonical, hash } => {
            if !matching::valid_slot(canonical)
                || !declared.contains(canonical)
                || !valid_hash(hash)
            {
                return Err("临时候选没有精确的官方槽位或有效摘要".into());
            }
            let file = resources::entry(&lib, canonical)
                .and_then(|entry| entry.files.iter().find(|file| &file.hash == hash))
                .ok_or("此槽位中的候选已不存在，请重新选择")?;
            let file_path = candidate_path(library, file)?;
            let (bytes, _, _) = disk::read_png(&file_path, check)?;
            if disk::digest(&bytes) != *hash {
                return Err("候选内容与库记录的摘要不符，请重新导入候选".into());
            }
            result.snapshot = json!({"sourceKind":"temporary-candidate","client":"offline",
                "candidate":{"canonical":canonical,"hash":hash,"name":file.source_name},
                "directoryFingerprint":disk::digest(format!("candidate:{canonical}:{hash}").as_bytes()),"files":[]});
            result
                .index
                .insert(canonical.clone(), vec![file_path.clone()]);
            result.candidate = Some((file_path, hash.clone()));
        }
        PreviewSource::Applied => {
            let directory = PathBuf::from(&lib.settings.modimg_path);
            if lib.settings.modimg_path.trim().is_empty() || !directory.is_dir() {
                return Err(
                    "实际应用来源需要可读取的游戏 Mod 目录；可切换到官方原版或临时候选".into(),
                );
            }
            let (stamp, files) = fingerprint::capture(&directory, check)?;
            (result.index, result.unknown) =
                disk::index(&directory, |name| matching::identify(name, &declared))?;
            result.snapshot = json!({"sourceKind":"actual-enabled-files","client":lib.settings.plugin_platform.as_deref().unwrap_or("local"),"directoryFingerprint":stamp,"files":files});
            result.directory = Some(directory);
        }
        PreviewSource::Original => unreachable!(),
    }
    result.library = lib;
    result.library_hash = Some(hash);
    Ok(result)
}

/// 功能：在原子发布前复核所选来源，原版预览无需访问库或游戏。入参：快照、库文件、观察和取消检查。返回：无。异常：来源变化或取消。
pub(crate) fn verify(
    captured: &CapturedSource,
    library: &Path,
    observations: &[Value],
    check: &impl Fn() -> Result<(), String>,
) -> Result<(), String> {
    check()?;
    if let Some(expected) = &captured.library_hash {
        if &resources::read_library(library)?.1 != expected {
            return Err("预览来源变化，请重新选择候选或刷新".into());
        }
    }
    if let Some(directory) = &captured.directory {
        if fingerprint::capture(directory, check)?.0
            != captured.snapshot["directoryFingerprint"]
                .as_str()
                .unwrap_or("")
        {
            return Err("预览来源变化，请刷新后重试".into());
        }
    }
    if let Some((path, hash)) = &captured.candidate {
        if disk::digest(&disk::read_png(path, check)?.0) != *hash {
            return Err("预览来源变化，候选内容已更改".into());
        }
    }
    disk::verify_hashes(&captured.index, observations, check)
}
