//! 管理可选的静态 UI 预览插件；签名清单是安装和资源读取的唯一信任边界。
use crate::*;
use ed25519_dalek::{Signature, Verifier, VerifyingKey};
use serde::Deserialize;
use serde_json::{json, Value};
use std::io::{Read, Write};
use std::sync::{Arc, Mutex, OnceLock};
use tauri::Manager;
mod install;
mod manifest;
pub(crate) use install::install;
use install::unpack_archive;
mod cache;
mod protocol;
use cache::PreviewCache;
pub(crate) use manifest::valid_install_id;
use manifest::*;
use protocol::content_type;
pub(crate) use protocol::serve;

pub(crate) fn verify_archive_manifest(
    raw: &[u8],
    signature: &str,
    public: &[u8; 32],
) -> Result<PreviewManifest, String> {
    manifest::verify_manifest_with_key(raw, signature, public)
}

const MANIFEST_MAX_BYTES: usize = 2 * 1024 * 1024;
const INDEX_MAX_BYTES: u64 = 16 * 1024 * 1024;
const MAX_PACKAGE_BYTES: u64 = 2 * 1024 * 1024 * 1024;
const MAX_PACKAGE_FILES: usize = 20_000;
const MAX_REQUEST_FILE_BYTES: u64 = 64 * 1024 * 1024;
const MOD_ASSET_MAX_BYTES: u64 = 32 * 1024 * 1024;

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PreviewManifest {
    pub schema: u32,
    pub id: String,
    pub version: String,
    pub app_range: String,
    pub protocol: u32,
    pub platform: String,
    pub entrypoint: String,
    pub files: Vec<PreviewFile>,
}

#[derive(Clone, Debug, Deserialize)]
pub(crate) struct PreviewFile {
    pub path: String,
    pub bytes: u64,
    pub sha256: String,
}

#[derive(Clone)]
pub(crate) struct VerifiedPreview {
    pub install_id: String,
    pub root: PathBuf,
    pub manifest: PreviewManifest,
    pub object_mime: HashMap<String, String>,
    pub pages: usize,
    index: Arc<Value>,
    official_assets: HashMap<String, HashMap<String, String>>,
}

#[derive(Clone)]
struct ModSessionAssets {
    id: String,
    install_id: String,
    root: PathBuf,
    overrides: HashMap<String, String>,
}

fn root() -> PathBuf {
    data_dir().join("auxiliary/ui-preview")
}
fn versions_root() -> PathBuf {
    root().join("versions")
}

fn version_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

fn manifest_cache() -> &'static Mutex<PreviewCache<VerifiedPreview>> {
    static CACHE: OnceLock<Mutex<PreviewCache<VerifiedPreview>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(PreviewCache::new(2)))
}

fn current_install_id() -> Result<String, String> {
    let value = fs::read_to_string(root().join("current")).map_err(|_| "UI 预览插件尚未安装")?;
    let id = value.trim();
    if !valid_install_id(id) {
        return Err("预览插件安装指针无效".into());
    }
    Ok(id.to_string())
}

pub(crate) fn asset_origin() -> &'static str {
    if cfg!(windows) {
        "http://apmm-preview.localhost"
    } else {
        "apmm-preview://localhost"
    }
}

pub(crate) fn installed() -> Result<Arc<VerifiedPreview>, String> {
    load_install(&current_install_id()?)
}

pub(crate) fn read_package_file(
    plugin: &VerifiedPreview,
    relative: &str,
) -> Result<Vec<u8>, String> {
    let file = plugin
        .manifest
        .files
        .iter()
        .find(|file| file.path == relative)
        .ok_or("资源不在预览插件的签名清单中")?;
    checked_file(&plugin.root, file, MAX_REQUEST_FILE_BYTES)
}

pub(crate) fn read_index(plugin: &VerifiedPreview) -> Result<Arc<Value>, String> {
    Ok(plugin.index.clone())
}

pub(crate) fn read_scene(plugin: &VerifiedPreview, scene_id: &str) -> Result<Value, String> {
    let index = read_index(plugin)?;
    let entry = index["scenes"]
        .as_array()
        .into_iter()
        .flatten()
        .find(|row| row["id"].as_str() == Some(scene_id) && row["kind"] == "official")
        .ok_or("此场景不在已安装预览插件中")?;
    let relative = entry["path"].as_str().ok_or("插件场景路径无效")?;
    let scene: Value = serde_json::from_slice(&read_package_file(plugin, relative)?)
        .map_err(|error| error.to_string())?;
    if scene["schema"] != "apmm.ui-scene" || scene["schema_version"] != 1 || scene["id"] != scene_id
    {
        return Err("预览插件场景身份不匹配".into());
    }
    Ok(scene)
}

/// 导出时只解析本场景已签名的逻辑素材，不把前端字符串当文件路径。
pub(crate) fn resolve_scene_asset(
    plugin: &VerifiedPreview,
    scene_id: &str,
    logical_path: &str,
) -> Result<(PathBuf, String, String), String> {
    let relative = plugin
        .official_assets
        .get(scene_id)
        .and_then(|rows| rows.get(logical_path))
        .ok_or("场景素材未在插件索引中声明")?;
    let spec = plugin
        .manifest
        .files
        .iter()
        .find(|file| file.path == *relative)
        .ok_or("插件素材对象未签名")?;
    if !crate::downloads::checked(&plugin.root.join(relative), spec.bytes, &spec.sha256) {
        return Err("插件素材摘要校验失败".into());
    }
    let mime = plugin
        .object_mime
        .get(relative)
        .ok_or("插件素材 MIME 缺失")?
        .to_string();
    Ok((plugin.root.join(relative), spec.sha256.clone(), mime))
}

/// 仅在显式离线导出时读取插件运行文件；普通会话不保存查看器脚本副本。
pub(crate) fn export_runtime(
    plugin: &VerifiedPreview,
) -> Result<std::collections::BTreeMap<String, Vec<u8>>, String> {
    let mut files = std::collections::BTreeMap::new();
    for row in plugin
        .manifest
        .files
        .iter()
        .filter(|row| row.path.starts_with("viewer/"))
    {
        let name = row
            .path
            .strip_prefix("viewer/")
            .ok_or("查看器文件路径无效")?;
        if name == "plugin-bootstrap.js" || name == "index.html" {
            continue;
        }
        files.insert(name.to_string(), read_package_file(plugin, &row.path)?);
    }
    let entry = read_package_file(plugin, &plugin.manifest.entrypoint)?;
    let html = String::from_utf8(entry).map_err(|error| error.to_string())?;
    if !files.contains_key("export-bundle.js") || !files.contains_key("export-boot.js") {
        return Err("预览插件未包含完整离线导出启动器".into());
    }
    let html = html.replace("<script src=\"plugin-bootstrap.js\"></script>", "<script src=\"preview-data.js\"></script><script src=\"export-bundle.js\"></script><script src=\"export-boot.js\"></script>");
    files.insert("viewer.html".into(), html.into_bytes());
    Ok(files)
}

pub(crate) fn load_install(install_id: &str) -> Result<Arc<VerifiedPreview>, String> {
    if !valid_install_id(install_id) || current_install_id().is_err() {
        return Err("预览插件未安装或安装标识无效".into());
    }
    let generation = {
        let cache = manifest_cache().lock().map_err(|_| "预览插件缓存不可用")?;
        if let Some(value) = cache.get(|value| value.install_id == install_id) {
            return Ok(value);
        }
        cache.generation()
    };
    let base = versions_root()
        .canonicalize()
        .map_err(|_| "预览插件版本目录缺失")?;
    let directory = versions_root()
        .join(install_id)
        .canonicalize()
        .map_err(|error| error.to_string())?;
    if directory.parent() != Some(base.as_path()) {
        return Err("预览插件目录越界".into());
    }
    let manifest = read_signed_manifest(&directory)?;
    let (pages, object_mime) = index_metadata(&directory, &manifest)?;
    let entrypoint = manifest
        .files
        .iter()
        .find(|file| file.path == manifest.entrypoint)
        .ok_or("预览插件入口缺失")?;
    checked_file(&directory, entrypoint, MAX_REQUEST_FILE_BYTES)?;
    let index_file = manifest
        .files
        .iter()
        .find(|file| file.path == "preview-index.json")
        .ok_or("预览索引缺失")?;
    let index: Value =
        serde_json::from_slice(&checked_file(&directory, index_file, INDEX_MAX_BYTES)?)
            .map_err(|error| error.to_string())?;
    let mut official_assets = HashMap::new();
    for (scene_id, rows) in index["resources"]["official"]
        .as_object()
        .into_iter()
        .flatten()
    {
        let mut paths = HashMap::new();
        for row in rows.as_object().into_iter().flat_map(|rows| rows.values()) {
            if let (Some(logical), Some(path)) = (row["logicalPath"].as_str(), row["path"].as_str())
            {
                paths.insert(logical.to_string(), path.to_string());
            }
        }
        official_assets.insert(scene_id.clone(), paths);
    }
    let result = Arc::new(VerifiedPreview {
        install_id: install_id.to_string(),
        root: directory,
        manifest,
        object_mime,
        pages,
        index: Arc::new(index),
        official_assets,
    });
    let mut cache = manifest_cache().lock().map_err(|_| "预览插件缓存不可用")?;
    // 签名读取期间若发生安装或卸载，旧结果不能重新填回已清除的缓存。
    cache.insert(generation, result.clone(), |value| {
        value.install_id == install_id
    })?;
    Ok(result)
}

#[tauri::command]
pub fn ui_preview_status() -> Value {
    match current_install_id().and_then(|id| load_install(&id).map(|plugin| (id, plugin))) {
        Ok((id, plugin)) => json!({
            "installed": true, "valid": true, "version": plugin.manifest.version,
            "bytes": plugin.manifest.files.iter().map(|file| file.bytes).sum::<u64>(),
            "pages": plugin.pages, "entrypoint": format!("{}/{id}/{}", asset_origin(), plugin.manifest.entrypoint),
            "message": "签名与资源索引有效；预览页面仅在打开时加载。"
        }),
        Err(error) if error == "UI 预览插件尚未安装" => {
            json!({"installed":false,"valid":false,"message":error})
        }
        Err(error) => json!({"installed":true,"valid":false,"message":error}),
    }
}

#[tauri::command]
pub async fn ui_preview_check_update() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let config = crate::aux_manifest::config();
        let base = config["uiPreviewBaseUrl"].as_str().ok_or("UI 预览插件更新源未配置")?;
        let raw = crate::preview_engine::http_download(&format!("{base}/release.json"), 2 * 1024 * 1024, None, "ui-preview-update", None, None, "检查 UI 预览插件更新")?;
        let release: Value = serde_json::from_slice(&raw).map_err(|error| error.to_string())?;
        let manifest_text = release["manifest"].as_str().ok_or("更新清单缺少签名内容")?;
        let manifest = verify_manifest(manifest_text.as_bytes(), release["signature"].as_str().ok_or("更新清单缺少签名")?)?;
        let archive_bytes = release["bytes"].as_u64().filter(|size| *size > 0 && *size <= MAX_PACKAGE_BYTES).ok_or("更新包大小无效")?;
        let archive_hash = release["sha256"].as_str().filter(|hash| valid_sha256(hash)).ok_or("更新包摘要无效")?;
        let urls = release["urls"].as_array().ok_or("更新源缺少下载地址")?;
        if urls.is_empty() || urls.iter().any(|url| url.as_str().is_none_or(|url| !url.starts_with(&format!("{base}/")))) { return Err("更新包来源超出受信任目录".into()); }
        let installed = current_install_id().ok().and_then(|id| load_install(&id).ok()).map(|plugin| plugin.manifest.version.clone());
        let available = installed.as_deref().is_none_or(|value| semver::Version::parse(&manifest.version).ok() > semver::Version::parse(value).ok());
        Ok(json!({"availableVersion":if available { Some(manifest.version) } else { None },"bytes":archive_bytes,"sha256":archive_hash,"compatible":true,"protocol":manifest.protocol,"urls":urls}))
    }).await.map_err(|error| error.to_string())?
}

#[tauri::command]
pub fn ui_preview_uninstall() -> Result<Value, String> {
    let _guard = version_lock()
        .try_lock()
        .map_err(|_| "UI 预览插件正在安装或读取")?;
    let id = current_install_id()?;
    let directory = versions_root().join(&id);
    let manifest = read_signed_manifest(&directory).ok();
    fs::remove_file(root().join("current")).map_err(|error| error.to_string())?;
    manifest_cache()
        .lock()
        .map_err(|_| "预览插件缓存不可用")?
        .clear();
    if let Some(manifest) = manifest {
        remove_owned_plugin_files(&directory, &manifest);
    }
    for entry in fs::read_dir(versions_root())
        .into_iter()
        .flatten()
        .flatten()
    {
        let name = entry.file_name().to_string_lossy().to_string();
        if !valid_install_id(&name) || name == id {
            continue;
        }
        let path = entry.path();
        if let Ok(manifest) = read_signed_manifest(&path) {
            remove_owned_plugin_files(&path, &manifest);
        }
    }
    protocol::session_cache()
        .lock()
        .map_err(|_| "Mod 会话缓存不可用")?
        .clear();
    Ok(json!({"uninstalled":true,"assetsPreserved":true}))
}

fn remove_owned_plugin_files(directory: &Path, manifest: &PreviewManifest) {
    if ensure_plain_path(&versions_root(), directory).is_err() {
        return;
    }
    let Ok(real_root) = directory.canonicalize() else {
        return;
    };
    for relative in manifest
        .files
        .iter()
        .map(|file| file.path.as_str())
        .chain(["plugin.json", "plugin.sig"])
    {
        let path = directory.join(relative);
        if ensure_plain_path(directory, &path).is_err() {
            continue;
        }
        let Ok(metadata) = fs::symlink_metadata(&path) else {
            continue;
        };
        if metadata.file_type().is_symlink()
            || !metadata.is_file()
            || !path
                .canonicalize()
                .is_ok_and(|real| real.starts_with(&real_root))
        {
            continue;
        }
        let _ = fs::remove_file(path);
    }
    for relative in manifest.files.iter().map(|file| file.path.as_str()) {
        let mut parent = directory.join(relative);
        while let Some(path) = parent.parent() {
            if path == directory {
                break;
            }
            if path
                .canonicalize()
                .is_ok_and(|real| real.starts_with(&real_root))
            {
                let _ = fs::remove_dir(path);
            }
            parent = path.to_path_buf();
        }
    }
    let _ = fs::remove_dir(directory);
}

#[cfg(test)]
#[path = "../../../test/rust/ui_preview_plugin/tests.rs"]
mod tests;
