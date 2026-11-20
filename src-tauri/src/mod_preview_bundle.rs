//! 用途：按内容去重并事务发布完整离线目录。
use crate::{mod_preview_cache as cache, mod_preview_resources as resources};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
};
const PAGES: [&str; 5] = ["Home", "Hero", "Fashion", "NewGameLibrary", "AccountInfo"];
const UNRELEASED_SLOTS: [&str; 15] = [
    "UT_Hero_Card2_307",
    "UT_Hero_Card2_308",
    "UT_Hero_Card_307",
    "UT_Hero_Card_308",
    "UT_Hero_ProfilePhoto_307",
    "UT_Hero_ProfilePhoto_308",
    "UT_Hero_RolePhoto_307",
    "UT_Hero_RolePhoto_308",
    "UT_AccountBackground_121_03",
    "UT_AccountBackground_71604",
    "UT_AccountBackground_71605",
    "UT_AccountBackground_71606",
    "UT_AccountHeadShot_70204",
    "UT_AccountHeadShot_70205",
    "UT_AccountHeadShot_70990",
];
struct Asset {
    source: PathBuf,
    relative: String,
    bytes: u64,
    hash: String,
}
/// 功能：串行读取文件并计算完整哈希。入参：文件及取消检查。返回：摘要与字节数。异常：读取失败或取消。
fn fingerprint(
    path: &Path,
    check: &impl Fn() -> Result<(), String>,
) -> Result<(String, u64), String> {
    let mut file = fs::File::open(path).map_err(|e| format!("缺失资源 {}：{e}", path.display()))?;
    let mut hash = Sha256::new();
    let mut buffer = [0u8; 65536];
    let mut size = 0;
    loop {
        check()?;
        let count = file.read(&mut buffer).map_err(|e| e.to_string())?;
        if count == 0 {
            break;
        }
        hash.update(&buffer[..count]);
        size += count as u64;
    }
    Ok((format!("{:x}", hash.finalize()), size))
}
/// 功能：查询目标盘可用空间。入参：已存在的输出目录。返回：可用字节数。异常：系统查询失败。
#[cfg(windows)]
fn available(path: &Path) -> Result<u64, String> {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    extern "system" {
        fn GetDiskFreeSpaceExW(
            path: *const u16,
            available: *mut u64,
            total: *mut u64,
            free: *mut u64,
        ) -> i32;
    }
    let wide: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
    let (mut available, mut total, mut free) = (0, 0, 0);
    if unsafe { GetDiskFreeSpaceExW(wide.as_ptr(), &mut available, &mut total, &mut free) } == 0 {
        return Err(std::io::Error::last_os_error().to_string());
    }
    Ok(available)
}
/// 功能：阻止未实现空间预检的平台发布包。入参：输出目录。返回：错误。异常：当前平台没有空间适配。
#[cfg(not(windows))]
fn available(_path: &Path) -> Result<u64, String> {
    Err("当前构建缺少目标盘空间查询适配，未发布完整包".into())
}
/// 功能：校验声明为未发布的资源只能属于已确认版本和精确槽位。入参：场景与页面。返回：无。异常：未发布记录越界或来源不匹配。
fn validate_unreleased(scene: &Value, page: &str) -> Result<(), String> {
    let Some(rows) = scene["preview_unreleased_resources"].as_array() else {
        return Ok(());
    };
    for row in rows {
        let key = row["resource"].as_str().ok_or("未发布资源标识无效")?;
        let slot = key
            .strip_prefix("external:")
            .ok_or_else(|| format!("{page} 未发布资源键无效：{key}"))?;
        let allowed = UNRELEASED_SLOTS.contains(&slot);
        let version = row["gameVersion"].as_str() == Some("3.3.0")
            && row["catalogHash"].as_str() == Some("ecea34f6b971b4e45a275d5597b33e7f");
        let source = scene["source"]["game_version"] == "3.3.0"
            && scene["source"]["catalog_hash"] == "ecea34f6b971b4e45a275d5597b33e7f";
        if !allowed
            || !version
            || !source
            || row["status"] != "unreleased"
            || scene["resources"][key]["path"].as_str().is_some()
        {
            return Err(format!("{page} 未发布资源声明无效：{key}"));
        }
    }
    if !rows.is_empty() && scene["preview_completeness_scope"] != "current-version-released-content"
    {
        return Err(format!("{page} 未发布资源范围标记无效"));
    }
    Ok(())
}
/// 功能：验证完整页面能力和目录资源缺失。入参：场景及页面。返回：无。异常：版本或资源覆盖不完整。
fn validate(scene: &Value, page: &str) -> Result<(), String> {
    if scene["preview_data_version"] != 2
        || scene["mod_bindings_version"] != 2
        || scene["preview_catalog"]["version"] != 2
    {
        return Err(format!("{page} 仍为旧静态快照，不能标为完整目录"));
    }
    if scene["preview_catalog"]["issues"]
        .as_array()
        .is_some_and(|rows| !rows.is_empty())
    {
        return Err(format!(
            "{page} 官方目录缺失：{}",
            scene["preview_catalog"]["issues"]
        ));
    }
    validate_unreleased(scene, page)?;
    if let Some(required) = scene["preview_required_resources"].as_array() {
        for key in required {
            let key = key.as_str().ok_or("必要资源标识无效")?;
            if scene["resources"][key]["path"].as_str().is_none() {
                return Err(format!("{page} 缺少必要资源：{key}"));
            }
        }
    } else {
        return Err(format!("{page} 缺少完整资源声明，必须重新准备模板"));
    }
    if scene["preview_coverage"].as_array().is_some_and(|rows| {
        rows.iter()
            .any(|row| row["missingCount"].as_u64().unwrap_or(0) > 0)
    }) {
        return Err(format!(
            "{page} 官方内容覆盖不完整：{}",
            scene["preview_coverage"]
        ));
    }
    for node in scene["nodes"].as_array().into_iter().flatten() {
        let text = &node["text"];
        if let Some(name) = text["font"].as_str().filter(|name| !name.is_empty()) {
            let key = text["font_resource"]
                .as_str()
                .ok_or_else(|| format!("{page} 缺少必要字体：{name}"))?;
            let font = &scene["fonts"][key];
            if font["path"].as_str().is_none()
                || !font["aliases"]
                    .as_array()
                    .is_some_and(|names| names.iter().any(|item| item.as_str() == Some(name)))
            {
                return Err(format!("{page} 字体绑定无效：{name}"));
            }
        }
    }
    Ok(())
}
/// 功能：收集并改写一组精确资源引用。入参：资源表、源根目录、资产清单与取消检查。返回：无。异常：路径越界、损坏或缺失。
fn collect(
    group: &mut Value,
    base: &Path,
    assets: &mut BTreeMap<String, Asset>,
    check: &impl Fn() -> Result<(), String>,
    plugin: Option<(&crate::ui_preview_plugin::VerifiedPreview, &str)>,
) -> Result<(), String> {
    let root = base.canonicalize().map_err(|error| error.to_string())?;
    for resource in group
        .as_object_mut()
        .into_iter()
        .flatten()
        .map(|(_, value)| value)
    {
        check()?;
        let Some(relative) = resource["path"].as_str() else {
            continue;
        };
        if !resources::safe_relative(relative) {
            return Err(format!("资源路径越界：{relative}"));
        }
        let (source, hash, bytes, extension) = if let Some((installed, scene_id)) = plugin {
            let (source, expected, mime) =
                crate::ui_preview_plugin::resolve_scene_asset(installed, scene_id, relative)?;
            let (hash, bytes) = fingerprint(&source, check)?;
            if hash != expected {
                return Err("插件素材内容已改变".into());
            }
            let extension = match mime.as_str() {
                "image/png" => "png",
                "image/webp" => "webp",
                "image/jpeg" => "jpg",
                "font/ttf" => "ttf",
                "font/otf" => "otf",
                "font/woff" => "woff",
                "font/woff2" => "woff2",
                _ => return Err("插件素材格式不能导出".into()),
            };
            (source, hash, bytes, extension.to_string())
        } else {
            let source = base
                .join(relative)
                .canonicalize()
                .map_err(|error| format!("资源 {relative} 无法读取：{error}"))?;
            if !source.starts_with(&root) {
                return Err("资源越出模板目录".into());
            }
            let (hash, bytes) = fingerprint(&source, check)?;
            if resource["sha256"]
                .as_str()
                .is_some_and(|expected| expected != hash)
            {
                return Err(format!("资源内容校验失败：{relative}"));
            }
            let extension = source
                .extension()
                .and_then(|value| value.to_str())
                .ok_or("资源缺少扩展名")?
                .to_string();
            if !["png", "webp", "ttf", "otf", "woff", "woff2"].contains(&extension.as_str()) {
                return Err(format!("资源格式不支持：{extension}"));
            }
            (source, hash, bytes, extension)
        };
        let destination = format!("assets/{hash}.{extension}");
        assets.entry(destination.clone()).or_insert(Asset {
            source,
            relative: destination.clone(),
            bytes,
            hash: hash.clone(),
        });
        resource["path"] = json!(destination);
        resource["sha256"] = json!(hash);
    }
    Ok(())
}
/// 功能：序列化可在文件协议读取的安全脚本数据。入参：对象。返回：转义后的 JSON。异常：序列化失败。
fn encode(value: &Value) -> Result<String, String> {
    Ok(serde_json::to_string(value)
        .map_err(|e| e.to_string())?
        .replace('<', "\\u003c")
        .replace('\u{2028}', "\\u2028")
        .replace('\u{2029}', "\\u2029"))
}
/// 功能：把五个模板和同一实际目录快照发布为完整包。入参：源缓存、会话标识、目标根及取消标志。返回：包摘要。异常：版本、缺失、来源不一致、空间不足或取消。
pub(crate) fn export_complete(
    source: &Path,
    output: &Path,
    ids: &[String],
    cancel: &AtomicBool,
) -> Result<Value, String> {
    export_with_space(source, output, ids, cancel, available)
}
/// 功能：执行可注入空间查询的完整包事务。入参：缓存、目标、页面会话、取消标志及查询函数。返回：发布摘要。异常：校验、复制或发布失败。
pub(crate) fn export_with_space(
    source: &Path,
    output: &Path,
    ids: &[String],
    cancel: &AtomicBool,
    space: impl FnOnce(&Path) -> Result<u64, String>,
) -> Result<Value, String> {
    let check = || {
        if cancel.load(Ordering::Acquire) {
            Err("完整离线导出已取消".into())
        } else {
            Ok(())
        }
    };
    check()?;
    let mut sessions = BTreeMap::new();
    let mut assets = BTreeMap::new();
    let mut identity = None;
    let mut source_version = None;
    let mut export_plugin = None;
    for id in ids {
        check()?;
        let loaded = cache::read(source, id)?;
        let base = Path::new(loaded["basePath"].as_str().ok_or("缓存目录无效")?);
        let mut session = loaded["session"].clone();
        let page = session["scene"]["preview_page"]
            .as_str()
            .ok_or("页面身份缺失")?
            .to_string();
        if !PAGES.contains(&page.as_str()) || sessions.contains_key(&page) {
            return Err(format!("完整包页面重复或不受支持：{page}"));
        }
        validate(&session["scene"], &page)?;
        let stamp = session["snapshot"]["directoryFingerprint"]
            .as_str()
            .ok_or("快照缺少完整目录校验值")?
            .to_string();
        if identity.as_ref().is_some_and(|previous| previous != &stamp) {
            return Err("准备期间预览来源发生变化，未发布混合快照".into());
        }
        identity = Some(stamp);
        let version = session["scene"]["source"]["catalog_hash"]
            .as_str()
            .filter(|v| !v.is_empty())
            .ok_or("页面缺少官方资源版本校验值")?
            .to_string();
        if source_version.as_ref().is_some_and(|old| old != &version) {
            return Err("页面的官方资源版本不一致".into());
        }
        source_version = Some(version);
        let install_id = session["pluginInstallId"]
            .as_str()
            .ok_or("会话没有绑定可导出的预览插件")?;
        let plugin = crate::ui_preview_plugin::load_install(install_id)?;
        let scene_id = session["sourceSceneId"]
            .as_str()
            .ok_or("会话缺少官方场景身份")?
            .to_string();
        collect(
            &mut session["scene"]["resources"],
            base,
            &mut assets,
            &check,
            Some((&plugin, &scene_id)),
        )?;
        collect(
            &mut session["scene"]["fonts"],
            base,
            &mut assets,
            &check,
            Some((&plugin, &scene_id)),
        )?;
        collect(&mut session["overrides"], base, &mut assets, &check, None)?;
        export_plugin = Some(plugin);
        session["snapshot"]["sourceKind"] = json!("exported-snapshot");
        sessions.insert(page, session);
    }
    if sessions.keys().map(String::as_str).collect::<BTreeSet<_>>() != PAGES.into_iter().collect() {
        return Err("完整包必须包含主菜单、角色、装扮、图鉴和名片的全部模板".into());
    }
    let plugin = export_plugin.ok_or("导出缺少已签名查看器")?;
    let mut files = crate::ui_preview_plugin::export_runtime(&plugin)?;
    let mut entries = Vec::new();
    for page in PAGES {
        let session = &sessions[page];
        let path = format!("pages/{page}.js");
        files.insert(
            path.clone(),
            format!(
                "globalThis.APMM_PREVIEW_PAGES??={{}};globalThis.APMM_PREVIEW_PAGES[{}]={};
",
                encode(&json!(page))?,
                encode(session)?
            )
            .into_bytes(),
        );
        entries.push(json!({"page":page,"path":path}));
    }
    let times: Vec<_> = sessions
        .values()
        .filter_map(|s| s["snapshot"]["capturedAt"].as_u64())
        .collect();
    let unreleased:Vec<_>=sessions.iter().flat_map(|(page,session)|session["scene"]["preview_unreleased_resources"].as_array().into_iter().flatten().map(move |row|json!({"page":page,"resource":row["resource"],"reason":row["reason"],"gameVersion":row["gameVersion"],"catalogHash":row["catalogHash"]}))).collect();
    let manifest = json!({"schema":"apmm.preview-bundle","version":2,"previewDataVersion":2,"complete":true,"completenessScope":"current-version-released-content","unreleased":unreleased,"sourceKind":"exported-snapshot","capturedAt":times.iter().max(),"captureStartedAt":times.iter().min(),"directoryFingerprint":identity,"gameVersion":sessions["Home"]["scene"]["source"]["game_version"],"pages":entries,"assetCount":assets.len(),"assets":assets.values().map(|a|json!({"path":a.relative,"bytes":a.bytes,"sha256":a.hash})).collect::<Vec<_>>()});
    files.insert(
        "preview-data.js".into(),
        format!(
            "globalThis.APMM_PREVIEW_MANIFEST={};
",
            encode(&manifest)?
        )
        .into_bytes(),
    );
    files.insert(
        "manifest.json".into(),
        serde_json::to_vec_pretty(&manifest).map_err(|e| e.to_string())?,
    );
    files.insert("index.html".into(), files["viewer.html"].clone());
    files.insert("使用说明.txt".into(),"当前版本已发布内容的完整官方静态预览包（数据版本二）。
复制整个目录后打开 index.html，无需游戏、网络、账号或 OpenFairyGUI。
目录与页面以本地官方配置为准；全部交互仅改变查看状态。
已确认的官方暂未发布条目单独标记在 manifest.json 的 unreleased 中，不伪造图片，也不作为解包失败；真实缺失或损坏仍会阻断导出。
Mod 为导出时所选来源的快照，时间和来源在查看器显示。
三维模型、视频和游戏运行效果不模拟。
".as_bytes().to_vec());
    let required = assets.values().map(|a| a.bytes).sum::<u64>()
        + files.values().map(|f| f.len() as u64).sum::<u64>();
    fs::create_dir_all(output).map_err(|e| e.to_string())?;
    let free = space(output)?;
    if free < required + 16 * 1024 * 1024 {
        return Err(format!(
            "磁盘空间不足：需要 {required} 字节及 16 MiB 写入余量，可用 {free} 字节"
        ));
    }
    let id = uuid::Uuid::new_v4().simple().to_string()[..20].to_string();
    let pending = cache::begin(output, &id)?;
    let result = (|| {
        for asset in assets.values() {
            check()?;
            let target = pending.join(&asset.relative);
            fs::create_dir_all(target.parent().ok_or("资源目标无效")?)
                .map_err(|e| e.to_string())?;
            let mut input = fs::File::open(&asset.source).map_err(|e| e.to_string())?;
            let mut out = fs::File::create(&target).map_err(|e| e.to_string())?;
            let mut hash = Sha256::new();
            let mut buf = [0u8; 65536];
            loop {
                check()?;
                let n = input.read(&mut buf).map_err(|e| e.to_string())?;
                if n == 0 {
                    break;
                }
                out.write_all(&buf[..n]).map_err(|e| e.to_string())?;
                hash.update(&buf[..n]);
            }
            if format!("{:x}", hash.finalize()) != asset.hash {
                return Err(format!("写入时资源变化：{}", asset.relative));
            }
        }
        for (name, bytes) in &files {
            check()?;
            let path = pending.join(name);
            fs::create_dir_all(path.parent().ok_or("文件目标无效")?).map_err(|e| e.to_string())?;
            fs::write(path, bytes).map_err(|e| e.to_string())?;
        }
        check()?;
        let destination = output.join(&id);
        cache::commit(&pending, &destination)?;
        Ok(
            json!({"status":"ok","directory":destination,"pageCount":5,"assetCount":assets.len(),"bytes":required,"sourceKind":"exported-snapshot","previewDataVersion":2}),
        )
    })();
    if result.is_err() {
        let _ = cache::remove_owned(output, &pending);
    }
    result
}
