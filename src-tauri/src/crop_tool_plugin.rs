//! 管理裁切工具的签名点位包；安装和读取均校验清单、来源变体及文件摘要。
use crate::*;
use ed25519_dalek::{Signature, Verifier, VerifyingKey};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::{atomic::Ordering, Mutex, OnceLock};
use tauri::Manager;

const PLUGIN_ID: &str = "apmm.crop-tool";
const PROFILE_FILE: &str = "crop-profiles.json";
const MAX_ARCHIVE_BYTES: u64 = 64 * 1024 * 1024;
const MAX_PROFILE_BYTES: u64 = 32 * 1024 * 1024;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CropManifest {
    pub schema: u32,
    pub id: String,
    pub version: String,
    pub app_range: String,
    pub protocol: u32,
    pub platform: String,
    pub entrypoint: String,
    pub files: Vec<CropPluginFile>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CropPluginFile {
    pub path: String,
    pub bytes: u64,
    pub sha256: String,
}

fn root() -> PathBuf {
    data_dir().join("auxiliary/crop-tool")
}

fn version_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

fn valid_install_id(value: &str) -> bool {
    value.len() == 32 && value.bytes().all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

fn parse_hex(value: &str) -> Result<Vec<u8>, String> {
    if value.len() % 2 != 0 || !value.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("插件签名编码无效".into());
    }
    (0..value.len()).step_by(2).map(|index| {
        u8::from_str_radix(&value[index..index + 2], 16).map_err(|error| error.to_string())
    }).collect()
}

fn target_prefix(target: &str) -> Option<&'static str> {
    match target {
        "card2" => Some("UT_Hero_Card2_"),
        "thin_card" => Some("UT_Hero_ThinCard_"),
        "role_photos" => Some("UT_Hero_RolePhoto_"),
        _ => None,
    }
}

fn source_suffix(source: &str) -> Option<&str> {
    let suffix = source.strip_prefix("UT_Hero_Card_")?;
    (suffix.ends_with(".png") && suffix.len() > 4 && suffix.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-' || byte == b'.'))
        .then_some(suffix)
}

/// 校验点位库的变体身份、裁切矩形和人工复核状态。
pub(crate) fn validate_profile_database(value: &Value) -> Result<(), String> {
    if value["schemaVersion"] != 1 || !value["profiles"].is_array() {
        return Err("裁切点位数据库版本无效".into());
    }
    let rows = value["profiles"].as_array().ok_or("裁切点位清单无效")?;
    if rows.len() > 10000 {
        return Err("裁切点位数量超出上限".into());
    }
    let mut seen = HashSet::new();
    for row in rows {
        let source = row["sourceCanonical"].as_str().ok_or("裁切源资源名缺失")?;
        let target = row["target"].as_str().ok_or("裁切目标缺失")?;
        let expected = format!("{}{}", target_prefix(target).ok_or("裁切目标无效")?, source_suffix(source).ok_or("裁切源变体名无效")?);
        if row["targetCanonical"].as_str() != Some(expected.as_str()) {
            return Err("裁切点位未与相同皮肤变体精确配对".into());
        }
        let key = format!("{source}|{target}");
        if !seen.insert(key) { return Err("裁切点位包含重复变体".into()); }
        let width = row["sourceWidth"].as_u64().filter(|value| (1..=16384).contains(value)).ok_or("裁切源宽度无效")?;
        let height = row["sourceHeight"].as_u64().filter(|value| (1..=16384).contains(value)).ok_or("裁切源高度无效")?;
        let status = row["status"].as_str().ok_or("裁切点位状态缺失")?;
        if !matches!(status, "needs-review" | "verified" | "manual" | "missing-reference" | "needs-calibration") {
            return Err("裁切点位状态无效".into());
        }
        if let Some(rect) = row.get("rect") {
            let x = rect["x"].as_u64().ok_or("裁切矩形横坐标无效")?;
            let y = rect["y"].as_u64().ok_or("裁切矩形纵坐标无效")?;
            let rect_width = rect["width"].as_u64().filter(|value| *value > 0).ok_or("裁切矩形宽度无效")?;
            let rect_height = rect["height"].as_u64().filter(|value| *value > 0).ok_or("裁切矩形高度无效")?;
            if x.checked_add(rect_width).is_none_or(|right| right > width) || y.checked_add(rect_height).is_none_or(|bottom| bottom > height) {
                return Err("裁切矩形超出原图边界".into());
            }
        } else if !matches!(status, "missing-reference" | "needs-calibration") {
            return Err("可用裁切点位缺少矩形坐标".into());
        }
    }
    Ok(())
}

fn validate_manifest(manifest: &CropManifest) -> Result<(), String> {
    if manifest.schema != 1 || manifest.id != PLUGIN_ID || manifest.protocol != 1 ||
        manifest.platform != "windows-x86_64" || manifest.entrypoint != PROFILE_FILE ||
        manifest.files.len() != 1 || manifest.files[0].path != PROFILE_FILE {
        return Err("裁切插件标识、入口或协议不兼容".into());
    }
    semver::Version::parse(&manifest.version).map_err(|error| error.to_string())?;
    let app_version = semver::Version::parse(env!("CARGO_PKG_VERSION")).map_err(|error| error.to_string())?;
    if !semver::VersionReq::parse(&manifest.app_range).map_err(|error| error.to_string())?.matches(&app_version) {
        return Err("裁切插件与当前 APMM 版本不兼容".into());
    }
    let file = &manifest.files[0];
    if file.bytes == 0 || file.bytes > MAX_PROFILE_BYTES || file.sha256.len() != 64 || !file.sha256.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("裁切插件点位文件大小或摘要无效".into());
    }
    Ok(())
}

fn verify_manifest_with_key(raw: &[u8], signature: &str, public: &[u8; 32]) -> Result<CropManifest, String> {
    if raw.len() > 1024 * 1024 { return Err("裁切插件清单过大".into()); }
    let signature = Signature::from_slice(&parse_hex(signature.trim())?).map_err(|error| error.to_string())?;
    VerifyingKey::from_bytes(public).map_err(|error| error.to_string())?
        .verify(raw, &signature).map_err(|_| "裁切插件签名校验失败")?;
    let manifest: CropManifest = serde_json::from_slice(raw).map_err(|error| error.to_string())?;
    validate_manifest(&manifest)?;
    Ok(manifest)
}

pub(crate) fn verify_archive_manifest(raw: &[u8], signature: &str, public: &[u8; 32]) -> Result<CropManifest, String> {
    verify_manifest_with_key(raw, signature, public)
}

fn trusted_manifest(directory: &Path) -> Result<(CropManifest, Vec<u8>), String> {
    let public = crate::aux_manifest::trusted_public_key()?;
    let raw = fs::read(directory.join("plugin.json")).map_err(|error| error.to_string())?;
    let signature = fs::read_to_string(directory.join("plugin.sig")).map_err(|error| error.to_string())?;
    let manifest = verify_manifest_with_key(&raw, &signature, &public)?;
    let file = &manifest.files[0];
    let path = directory.join(&file.path);
    let metadata = fs::symlink_metadata(&path).map_err(|error| error.to_string())?;
    if metadata.file_type().is_symlink() || !metadata.is_file() || metadata.len() != file.bytes {
        return Err("裁切插件点位文件类型或大小无效".into());
    }
    let bytes = fs::read(path).map_err(|error| error.to_string())?;
    if crate::sha256_bytes(&bytes) != file.sha256 { return Err("裁切插件点位文件摘要不匹配".into()); }
    let profiles: Value = serde_json::from_slice(&bytes).map_err(|error| error.to_string())?;
    validate_profile_database(&profiles)?;
    Ok((manifest, bytes))
}

fn current_install() -> Result<(String, PathBuf, CropManifest, Vec<u8>), String> {
    let id = fs::read_to_string(root().join("current")).map_err(|_| "裁切工具插件尚未安装")?;
    let id = id.trim();
    if !valid_install_id(id) { return Err("裁切工具插件安装指针无效".into()); }
    let directory = root().join("versions").join(id);
    let (manifest, profiles) = trusted_manifest(&directory)?;
    Ok((id.to_string(), directory, manifest, profiles))
}

/// 返回裁切插件的已安装版本与清单校验状态。
#[tauri::command]
pub fn crop_tool_plugin_status() -> Value {
    match current_install() {
        Ok((_, _, manifest, profiles)) => json!({"installed":true,"valid":true,"version":manifest.version,"bytes":manifest.files[0].bytes,"profileCount":serde_json::from_slice::<Value>(&profiles).ok().and_then(|value| value["profiles"].as_array().map(Vec::len)).unwrap_or(0)}),
        Err(error) if error == "裁切工具插件尚未安装" => json!({"installed":false,"valid":false,"message":error}),
        Err(error) => json!({"installed":true,"valid":false,"message":error}),
    }
}

/// 返回已安装并通过签名和摘要复核的裁切点位。
#[tauri::command]
pub fn crop_tool_plugin_profiles() -> Result<Value, String> {
    let (_, _, _, bytes) = current_install()?;
    serde_json::from_slice(&bytes).map_err(|error| error.to_string())
}

fn unpack_archive(archive_path: &Path, destination: &Path) -> Result<CropManifest, String> {
    let metadata = fs::symlink_metadata(archive_path).map_err(|error| error.to_string())?;
    if metadata.file_type().is_symlink() || !metadata.is_file() || metadata.len() == 0 || metadata.len() > MAX_ARCHIVE_BYTES {
        return Err("裁切插件 ZIP 类型或大小无效".into());
    }
    let mut archive = crate::zip_archive::open(fs::File::open(archive_path).map_err(|error| error.to_string())?)
        .map_err(|error| error.to_string())?;
    if archive.len() != 3 { return Err("裁切插件 ZIP 文件清单数量无效".into()); }
    let mut read_entry = |name: &str, maximum: u64| -> Result<Vec<u8>, String> {
        let entry = archive.by_name(name).map_err(|_| format!("裁切插件 ZIP 缺少文件：{name}"))?;
        if entry.is_dir() || entry.size() > maximum || entry.unix_mode().is_some_and(|mode| mode & 0o170000 == 0o120000) {
            return Err("裁切插件 ZIP 含有目录、链接或超大文件".into());
        }
        let mut bytes = Vec::new();
        entry.take(maximum + 1).read_to_end(&mut bytes).map_err(|error| error.to_string())?;
        Ok(bytes)
    };
    let manifest_raw = read_entry("plugin.json", 1024 * 1024)?;
    let signature = String::from_utf8(read_entry("plugin.sig", 1024)?).map_err(|error| error.to_string())?;
    let public = crate::aux_manifest::trusted_public_key()?;
    let manifest = verify_manifest_with_key(&manifest_raw, &signature, &public)?;
    let profile_bytes = read_entry(PROFILE_FILE, MAX_PROFILE_BYTES)?;
    let profile = &manifest.files[0];
    if profile_bytes.len() as u64 != profile.bytes || crate::sha256_bytes(&profile_bytes) != profile.sha256 {
        return Err("裁切插件点位文件摘要或长度不符".into());
    }
    let database: Value = serde_json::from_slice(&profile_bytes).map_err(|error| error.to_string())?;
    validate_profile_database(&database)?;
    fs::write(destination.join("plugin.json"), manifest_raw).map_err(|error| error.to_string())?;
    fs::write(destination.join("plugin.sig"), signature).map_err(|error| error.to_string())?;
    fs::write(destination.join(PROFILE_FILE), profile_bytes).map_err(|error| error.to_string())?;
    Ok(manifest)
}

fn write_current(value: &str) -> Result<(), String> {
    let directory = root();
    ensure_dir(&directory).map_err(|error| error.to_string())?;
    let temporary = directory.join(format!("current-{}.tmp", uuid::Uuid::new_v4()));
    fs::write(&temporary, value).map_err(|error| error.to_string())?;
    #[cfg(windows)]
    let result = {
        use std::os::windows::ffi::OsStrExt;
        use windows::{core::PCWSTR, Win32::Storage::FileSystem::*};
        let from = temporary.as_os_str().encode_wide().chain(Some(0)).collect::<Vec<_>>();
        let to = directory.join("current").as_os_str().encode_wide().chain(Some(0)).collect::<Vec<_>>();
        unsafe { MoveFileExW(PCWSTR(from.as_ptr()), PCWSTR(to.as_ptr()), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH).map_err(|error| error.to_string()) }
    };
    #[cfg(not(windows))]
    let result = fs::rename(&temporary, directory.join("current")).map_err(|error| error.to_string());
    if result.is_err() { let _ = fs::remove_file(temporary); }
    result
}

pub(crate) async fn install(app: &tauri::AppHandle, task_id: &str, args: Value, cancel: &std::sync::Arc<std::sync::atomic::AtomicBool>) -> Result<Value, String> {
    let archive = PathBuf::from(args["path"].as_str().filter(|value| !value.trim().is_empty()).ok_or("请选择裁切工具插件 ZIP")?);
    let handle = app.clone();
    let task = task_id.to_string();
    let cancel = cancel.clone();
    tauri::async_runtime::spawn_blocking(move || install_blocking(&handle, &task, &archive, &cancel))
        .await.map_err(|error| error.to_string())?
}

fn install_blocking(app: &tauri::AppHandle, task_id: &str, archive: &Path, cancel: &std::sync::atomic::AtomicBool) -> Result<Value, String> {
    let _guard = version_lock().lock().map_err(|_| "裁切插件版本锁不可用")?;
    let stage = crate::staging::create("crop-tool-install")?;
    let result = (|| {
        let manifest = unpack_archive(archive, &stage)?;
        if cancel.load(Ordering::Acquire) { return Err("裁切插件安装已取消".into()); }
        app.state::<tasks::TaskManager>().update(app, task_id, "verify", "裁切插件签名与点位数据已验证", 0.0, None);
        let install_id = uuid::Uuid::new_v4().simple().to_string();
        let versions = root().join("versions");
        ensure_dir(&versions).map_err(|error| error.to_string())?;
        let destination = versions.join(&install_id);
        fs::create_dir(&destination).map_err(|error| error.to_string())?;
        for name in ["plugin.json", "plugin.sig", PROFILE_FILE] {
            fs::copy(stage.join(name), destination.join(name)).map_err(|error| error.to_string())?;
        }
        trusted_manifest(&destination)?;
        crate::tasks::commit_phase(app)?;
        write_current(&install_id)?;
        Ok(json!({"installed":true,"version":manifest.version,"path":destination}))
    })();
    crate::staging::remove(stage)?;
    result
}

/// 卸载裁切点位包；用户资源库和游戏文件独立保留。
#[tauri::command]
pub fn crop_tool_plugin_uninstall() -> Result<Value, String> {
    let _guard = version_lock().try_lock().map_err(|_| "裁切插件正在安装或读取")?;
    let (id, directory, _, _) = current_install()?;
    fs::remove_file(root().join("current")).map_err(|error| error.to_string())?;
    fs::remove_dir_all(directory).map_err(|error| error.to_string())?;
    Ok(json!({"uninstalled":true,"versionId":id,"assetsPreserved":true}))
}

#[cfg(test)]
#[path = "../../test/rust/crop_tool_plugin.rs"]
mod tests;
