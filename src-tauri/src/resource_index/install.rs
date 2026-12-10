//! 独立资料包的签名、库存、兼容检查与原子版本切换。
//! Modified by OpenAI - 2026-12-10。仅写入资源索引自有目录，失败不改变用户库或当前版本。
use super::{
    catalog::{self, CatalogData, CatalogSnapshot},
    types::{CurrentPointer, IndexManifest},
};
use ed25519_dalek::{Signature, VerifyingKey};
use std::{
    collections::{HashMap, HashSet},
    fs,
    io::Read,
    path::Path,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
};

pub(crate) const MAX_ARCHIVE_BYTES: u64 = 64 * 1024 * 1024;
pub(crate) const MAX_CATALOG_BYTES: u64 = 32 * 1024 * 1024;
const OWNED: [&str; 3] = ["index.json", "index.sig", "catalog.json"];
pub(crate) struct Verified {
    pub snapshot: Arc<CatalogSnapshot>,
    pub manifest: IndexManifest,
    pub manifest_raw: Vec<u8>,
    pub signature_raw: Vec<u8>,
    pub catalog_raw: Vec<u8>,
}
fn hex(value: &str, bytes: usize) -> Result<Vec<u8>, String> {
    if value.len() != bytes * 2 || !value.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("资源索引签名或公钥格式无效".into());
    }
    (0..bytes)
        .map(|index| {
            u8::from_str_radix(&value[index * 2..index * 2 + 2], 16)
                .map_err(|_| "资源索引十六进制无效".into())
        })
        .collect()
}
pub(crate) fn trusted_public_key() -> Result<[u8; 32], String> {
    let config: serde_json::Value =
        serde_json::from_str(include_str!("../../../config/auxiliary.json"))
            .map_err(|_| "资源索引信任配置无效")?;
    hex(
        config["publicKey"].as_str().ok_or("资源索引信任公钥缺失")?,
        32,
    )?
    .try_into()
    .map_err(|_| "资源索引信任公钥长度无效".into())
}
pub(crate) fn verify_signed(raw: &[u8], signature: &[u8], public: &[u8; 32]) -> Result<(), String> {
    if raw.is_empty() || raw.len() > 1024 * 1024 {
        return Err("资源索引签名清单大小无效".into());
    }
    let signature = std::str::from_utf8(signature).map_err(|_| "资源索引签名编码无效")?;
    let signature =
        Signature::from_slice(&hex(signature.trim(), 64)?).map_err(|_| "资源索引签名长度无效")?;
    VerifyingKey::from_bytes(public)
        .map_err(|_| "资源索引信任公钥无效")?
        .verify_strict(raw, &signature)
        .map_err(|_| "资源索引签名校验失败".into())
}
fn revision_valid(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 96
        && value.as_bytes()[0].is_ascii_alphanumeric()
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"._-".contains(&byte))
}
pub(crate) fn valid_install_id(value: &str) -> bool {
    let Some((sequence, hash)) = value.split_once('-') else {
        return false;
    };
    sequence.parse::<u64>().is_ok_and(|value| value > 0)
        && hash.len() == 32
        && hash.bytes().all(|byte| byte.is_ascii_hexdigit())
}
fn manifest_valid(value: &IndexManifest) -> Result<(), String> {
    if value
        .summary
        .as_ref()
        .is_some_and(|summary| summary.len() > 4096)
    {
        return Err("资源索引摘要过长".into());
    }
    if value.schema != 1
        || value.sequence == 0
        || value.sequence > (1u64 << 53) - 1
        || !revision_valid(&value.revision)
    {
        return Err("资源索引格式或修订无效".into());
    }
    let current =
        semver::Version::parse(env!("CARGO_PKG_VERSION")).map_err(|error| error.to_string())?;
    if !semver::VersionReq::parse(&value.app_range)
        .map_err(|_| "资源索引兼容范围无效")?
        .matches(&current)
    {
        return Err("资源索引需要升级对应程序能力".into());
    }
    let supported = [
        "catalog:1",
        "resource-relations:1",
        "sprite-regions:1",
        "layout-models:1",
    ];
    if !value
        .capabilities
        .iter()
        .any(|capability| capability == "catalog:1")
        || value
            .capabilities
            .iter()
            .any(|capability| !supported.contains(&capability.as_str()))
    {
        return Err("资源索引声明了当前程序不支持的能力".into());
    }
    if value.files.len() != 1 || value.files[0].path != "catalog.json" {
        return Err("资源索引库存必须明确包含唯一 catalog.json".into());
    }
    let file = &value.files[0];
    if file.bytes == 0 || file.bytes > MAX_CATALOG_BYTES || hex(&file.sha256, 32).is_err() {
        return Err("资源索引内容大小或摘要无效".into());
    }
    Ok(())
}
pub(crate) fn verify_parts(
    manifest_raw: Vec<u8>,
    signature_raw: Vec<u8>,
    catalog_raw: Vec<u8>,
    public: &[u8; 32],
) -> Result<Verified, String> {
    verify_signed(&manifest_raw, &signature_raw, public)?;
    let manifest: IndexManifest = serde_json::from_slice(&manifest_raw)
        .map_err(|error| format!("资源索引清单无效：{error}"))?;
    manifest_valid(&manifest)?;
    let file = &manifest.files[0];
    if catalog_raw.len() as u64 != file.bytes
        || crate::sha256_bytes(&catalog_raw) != file.sha256.to_ascii_lowercase()
    {
        return Err("资源索引内容摘要或大小不匹配".into());
    }
    let raw_data: serde_json::Value = serde_json::from_slice(&catalog_raw)
        .map_err(|error| format!("资源索引数据格式无效：{error}"))?;
    catalog::validate_public_value(&raw_data)?;
    let data: CatalogData = serde_json::from_value(raw_data)
        .map_err(|error| format!("资源索引数据格式无效：{error}"))?;
    for (present, capability) in [
        (!data.relations.is_empty(), "resource-relations:1"),
        (!data.sprite_regions.is_empty(), "sprite-regions:1"),
        (!data.layouts.is_empty(), "layout-models:1"),
    ] {
        if present
            && !manifest
                .capabilities
                .iter()
                .any(|value| value == capability)
        {
            return Err(format!("资源索引专业资料未声明对应能力：{capability}"));
        }
    }
    let snapshot = Arc::new(catalog::build(&manifest.revision, manifest.sequence, data)?);
    Ok(Verified {
        snapshot,
        manifest,
        manifest_raw,
        signature_raw,
        catalog_raw,
    })
}
pub(crate) fn prepare_archive(path: &Path, public: &[u8; 32]) -> Result<Verified, String> {
    let file = fs::File::open(path).map_err(|error| format!("打开索引包失败：{error}"))?;
    if file.metadata().map_err(|error| error.to_string())?.len() > MAX_ARCHIVE_BYTES {
        return Err("资源索引包超过大小限制".into());
    }
    let mut archive = zip::ZipArchive::new(file).map_err(|_| "资源索引包不是有效 ZIP")?;
    if archive.len() != OWNED.len() {
        return Err("资源索引包库存不完整或含额外文件".into());
    }
    let mut names = HashSet::new();
    for index in 0..archive.len() {
        let file = archive.by_index(index).map_err(|error| error.to_string())?;
        let name = file.name().map_err(|_| "资源索引 ZIP 文件名编码无效")?;
        if !OWNED.contains(&name.as_ref())
            || !names.insert(name.into_owned())
            || file.is_dir()
            || file
                .unix_mode()
                .is_some_and(|mode| mode & 0o170000 == 0o120000)
        {
            return Err("资源索引包包含重复、越界或链接路径".into());
        }
    }
    let mut read = |name: &str, limit: u64| -> Result<Vec<u8>, String> {
        let mut file = archive
            .by_name(name)
            .map_err(|_| "资源索引包缺少签名库存")?;
        if file.size() > limit {
            return Err(format!("资源索引文件过大：{name}"));
        }
        let mut bytes = Vec::new();
        (&mut file)
            .take(limit + 1)
            .read_to_end(&mut bytes)
            .map_err(|error| error.to_string())?;
        if bytes.len() as u64 > limit {
            return Err(format!("资源索引文件解压超限：{name}"));
        }
        Ok(bytes)
    };
    let manifest = read("index.json", 1024 * 1024)?;
    let signature = read("index.sig", 1024)?;
    let catalog = read("catalog.json", MAX_CATALOG_BYTES)?;
    verify_parts(manifest, signature, catalog, public)
}
fn is_link(metadata: &fs::Metadata) -> bool {
    if metadata.file_type().is_symlink() {
        return true;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        metadata.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    {
        false
    }
}
pub(crate) fn plain_path(root: &Path, path: &Path) -> Result<(), String> {
    let relative = path.strip_prefix(root).map_err(|_| "资源索引路径越界")?;
    let mut current = root.to_path_buf();
    for component in std::iter::once(None).chain(relative.components().map(Some)) {
        if let Some(component) = component {
            if !matches!(component, std::path::Component::Normal(_)) {
                return Err("资源索引路径包含非法分量".into());
            }
            current.push(component.as_os_str());
        }
        if let Ok(metadata) = fs::symlink_metadata(&current) {
            if is_link(&metadata) {
                return Err("资源索引路径不能经过链接或重解析点".into());
            }
        }
    }
    Ok(())
}
fn read_owned(directory: &Path, name: &str, limit: u64) -> Result<Vec<u8>, String> {
    let path = directory.join(name);
    plain_path(directory, &path)?;
    let metadata = fs::metadata(&path).map_err(|error| error.to_string())?;
    if !metadata.is_file() || metadata.len() > limit {
        return Err("已安装资源索引文件大小无效".into());
    }
    fs::read(path).map_err(|error| error.to_string())
}
pub(crate) fn read_version(root: &Path, id: &str, public: &[u8; 32]) -> Result<Verified, String> {
    if !valid_install_id(id) {
        return Err("资源索引安装标识无效".into());
    }
    let directory = root.join("versions").join(id);
    plain_path(root, &directory)?;
    let result = verify_parts(
        read_owned(&directory, "index.json", 1024 * 1024)?,
        read_owned(&directory, "index.sig", 1024)?,
        read_owned(&directory, "catalog.json", MAX_CATALOG_BYTES)?,
        public,
    )?;
    if install_id(&result) != id {
        return Err("资源索引目录与签名清单不一致".into());
    }
    Ok(result)
}
pub(crate) fn install_id(value: &Verified) -> String {
    format!(
        "{}-{}",
        value.manifest.sequence,
        &crate::sha256_bytes(&value.manifest_raw)[..32]
    )
}

/// 历史修订的占用只依据签名清单，不要求旧包仍适合当前程序激活。
pub(crate) fn historical_manifest(
    root: &Path,
    id: &str,
    public: &[u8; 32],
) -> Result<IndexManifest, String> {
    if !valid_install_id(id) {
        return Err("历史索引标识无效".into());
    }
    let directory = root.join("versions").join(id);
    plain_path(root, &directory)?;
    let raw = read_owned(&directory, "index.json", 1024 * 1024)?;
    verify_signed(&raw, &read_owned(&directory, "index.sig", 1024)?, public)?;
    let manifest: IndexManifest = serde_json::from_slice(&raw).map_err(|_| "历史签名清单无效")?;
    if manifest.schema != 1
        || !revision_valid(&manifest.revision)
        || format!("{}-{}", manifest.sequence, &crate::sha256_bytes(&raw)[..32]) != id
    {
        return Err("历史索引目录与签名身份不一致".into());
    }
    Ok(manifest)
}

/// 普通资料更新仅新增或修正展示，不静默重定向已有用户资源的真实身份。
fn compatible(previous: &CatalogSnapshot, next: &CatalogSnapshot) -> Result<(), String> {
    let records: HashMap<_, _> = next
        .data
        .resources
        .iter()
        .map(|row| (&row.key, row))
        .collect();
    let sections: HashMap<_, _> = next
        .data
        .sections
        .iter()
        .map(|section| (&section.key, section))
        .collect();
    for old in &previous.data.sections {
        let section = sections
            .get(&old.key)
            .ok_or_else(|| format!("旧部位定义缺失，需要显式迁移：{}", old.key))?;
        if section.category != old.category || section.asset_dir != old.asset_dir {
            return Err(format!(
                "旧部位存储或匹配规则发生变化，需要显式迁移：{}",
                old.key
            ));
        }
    }
    for old in &previous.data.resources {
        let row = records
            .get(&old.key)
            .ok_or_else(|| format!("旧资源身份缺失，需要显式迁移：{}", old.key))?;
        if row.entity_id != old.entity_id
            || row.section != old.section
            || row.canonical != old.canonical
            || row.full_name != old.full_name
            || row.application_slot != old.application_slot
        {
            return Err(format!("旧资源应用身份发生变化，需要显式迁移：{}", old.key));
        }
    }
    Ok(())
}
pub(crate) fn activate_at(
    root: &Path,
    value: Verified,
    previous: &CatalogSnapshot,
    public: &[u8; 32],
    cancel: &AtomicBool,
) -> Result<(String, Arc<CatalogSnapshot>, serde_json::Value), String> {
    if cancel.load(Ordering::Acquire) {
        return Err("资源索引更新已取消，当前版本未改变".into());
    }
    if value.snapshot.sequence < previous.sequence {
        return Err("资源索引修订较旧，当前版本未改变".into());
    }
    compatible(previous, &value.snapshot)?;
    let id = install_id(&value);
    if value.snapshot.revision == previous.revision && value.snapshot.sequence != previous.sequence
    {
        return Err("同一资源索引修订不能复用为另一顺序或内容".into());
    }
    if value.snapshot.sequence == previous.sequence && value.snapshot.revision != previous.revision
    {
        return Err("同一索引顺序不能对应不同修订".into());
    }
    plain_path(root, &root.join("versions").join(&id))?;
    let mut previous_id = None;
    // 修订名与发布顺序都由历史签名占用，恢复旧指针不能允许分叉或降序。
    if let Ok(entries) = fs::read_dir(root.join("versions")) {
        for entry in entries.flatten() {
            let saved_id = entry.file_name().to_string_lossy().into_owned();
            if !valid_install_id(&saved_id) {
                continue;
            }
            let Ok(saved) = historical_manifest(root, &saved_id, public) else {
                continue;
            };
            if saved.sequence > value.snapshot.sequence {
                return Err("资源索引顺序低于已签名历史版本，当前版本未改变".into());
            }
            if saved.sequence == value.snapshot.sequence && saved_id != id {
                return Err("资源索引顺序已经使用，不能对应另一份签名资料".into());
            }
            if saved.revision == value.snapshot.revision && saved_id != id {
                return Err("资源索引修订已经使用，不能改变其签名内容".into());
            }
            if saved.revision == previous.revision
                && saved.sequence == previous.sequence
                && read_version(root, &saved_id, public).is_ok()
            {
                previous_id = Some(saved_id);
            }
        }
    }
    if value.snapshot.sequence == previous.sequence {
        let existing = read_version(root, &id, public)?;
        if existing.catalog_raw != value.catalog_raw {
            return Err("同一索引修订内容不一致".into());
        }
    }
    let directory = root.join("versions").join(&id);
    if directory.exists() {
        let existing = read_version(root, &id, public)?;
        if existing.manifest_raw != value.manifest_raw || existing.catalog_raw != value.catalog_raw
        {
            return Err("已存在的索引版本内容不一致".into());
        }
    } else {
        let pending = root.join(format!("pending-{}", uuid::Uuid::new_v4()));
        plain_path(root, &pending)?;
        let prepared = (|| {
            fs::create_dir_all(&pending).map_err(|error| error.to_string())?;
            for (name, raw) in [
                ("index.json", &value.manifest_raw),
                ("index.sig", &value.signature_raw),
                ("catalog.json", &value.catalog_raw),
            ] {
                fs::write(pending.join(name), raw).map_err(|error| error.to_string())?;
            }
            let _ = verify_parts(
                read_owned(&pending, "index.json", 1024 * 1024)?,
                read_owned(&pending, "index.sig", 1024)?,
                read_owned(&pending, "catalog.json", MAX_CATALOG_BYTES)?,
                public,
            )?;
            fs::create_dir_all(root.join("versions")).map_err(|error| error.to_string())?;
            fs::rename(&pending, &directory).map_err(|error| error.to_string())
        })();
        // 这里只清理由本次调用创建的三份暂存文件，未完成目录不会成为历史修订。
        for name in OWNED {
            let _ = fs::remove_file(pending.join(name));
        }
        let _ = fs::remove_dir(&pending);
        prepared?;
    }
    if cancel.load(Ordering::Acquire) {
        return Err("资源索引更新已取消，当前版本未改变".into());
    }
    let current = root.join("current.json");
    plain_path(root, &current)?;
    if fs::metadata(&current).is_ok_and(|metadata| metadata.len() > 1024 * 1024) {
        return Err("损坏索引指针过大，保留现场以便人工处理".into());
    }
    let old_raw = fs::read(&current).ok();
    let old_pointer = old_raw
        .as_ref()
        .and_then(|raw| serde_json::from_slice::<CurrentPointer>(raw).ok());
    let already_current = old_pointer.as_ref().is_some_and(|pointer| pointer.id == id)
        && value.snapshot.sequence == previous.sequence;
    if !already_current {
        if let Some(raw) = old_raw
            .filter(|_| old_pointer.as_ref().map(|pointer| &pointer.id) != previous_id.as_ref())
        {
            let diagnostic = root
                .join("damaged-pointers")
                .join(format!("current-{}.json", uuid::Uuid::new_v4()));
            plain_path(root, &diagnostic)?;
            fs::create_dir_all(diagnostic.parent().ok_or("诊断目录无效")?)
                .map_err(|error| error.to_string())?;
            fs::write(diagnostic, raw).map_err(|error| error.to_string())?;
        }
        if previous.sequence > 0 {
            let previous_id = previous_id.ok_or("原资料缺少可校验的安装身份，当前指针未改变")?;
            plain_path(root, &root.join("previous.json"))?;
            crate::file_verification::write_cache(
                &root.join("previous.json"),
                &CurrentPointer { id: previous_id },
            )?;
        }
        crate::file_verification::write_cache(&current, &CurrentPointer { id: id.clone() })?;
    }
    let added = value
        .snapshot
        .data
        .resources
        .iter()
        .filter(|row| previous.resource(&row.key).is_none())
        .count();
    let receipt = serde_json::json!({"revision":value.snapshot.revision,"sequence":value.snapshot.sequence,"resourceCount":value.snapshot.data.resources.len(),"previousRevision":previous.revision,"changed":value.snapshot.revision != previous.revision,"addedResourceCount":added,"summary":value.manifest.summary});
    Ok((id, value.snapshot, receipt))
}

#[cfg(test)]
#[path = "../../../test/rust/resource_index/install_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "../../../test/rust/resource_index/real_cache_tests.rs"]
mod real_cache_tests;
