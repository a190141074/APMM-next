//! 在不解压文件的前提下识别受信插件 ZIP，并复用安装器的清单验证规则。
//! 修改日期：2026-11-28。插件识别前校验双头，拒绝本地头与签名清单视图不同的归档。
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};
use ts_rs::TS;

const MAX_ARCHIVE_BYTES: u64 = 2 * 1024 * 1024 * 1024;
const MAX_MANIFEST_BYTES: usize = 2 * 1024 * 1024;
const MAX_SIGNATURE_BYTES: usize = 1024;
const MAX_PLUGIN_FILES: usize = 20_000;

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub struct PluginArchiveIdentity {
    pub id: String,
    pub version: String,
}

#[derive(Deserialize)]
struct ManifestHint {
    id: String,
}

struct VerifiedManifest {
    identity: PluginArchiveIdentity,
    files: Vec<(String, u64)>,
}

fn verify_manifest(
    raw: &[u8],
    signature: &str,
    public: &[u8; 32],
) -> Result<VerifiedManifest, String> {
    if raw.len() > MAX_MANIFEST_BYTES {
        return Err("插件清单过大".into());
    }
    let hint: ManifestHint = serde_json::from_slice(raw).map_err(|error| error.to_string())?;
    let (id, version, files) = match hint.id.as_str() {
        "asset-tool" => {
            let manifest = crate::aux_manifest::verify_with_key(raw, signature, public)?;
            let files = manifest
                .files
                .into_iter()
                .map(|file| (file.path, file.bytes))
                .collect();
            ("asset-tool", manifest.version, files)
        }
        "ui-preview" => {
            let manifest =
                crate::ui_preview_plugin::verify_archive_manifest(raw, signature, public)?;
            let files = manifest
                .files
                .into_iter()
                .map(|file| (file.path, file.bytes))
                .collect();
            ("ui-preview", manifest.version, files)
        }
        _ => return Err("不支持的插件 ZIP".into()),
    };
    Ok(VerifiedManifest {
        identity: PluginArchiveIdentity {
            id: id.to_string(),
            version,
        },
        files,
    })
}

#[cfg(test)]
fn verify_manifest_identity(
    raw: &[u8],
    signature: &str,
    public: &[u8; 32],
) -> Result<PluginArchiveIdentity, String> {
    Ok(verify_manifest(raw, signature, public)?.identity)
}

fn inspect_plugin_archive_with_key(
    path: &Path,
    public: &[u8; 32],
) -> Result<PluginArchiveIdentity, String> {
    if !path
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| extension.eq_ignore_ascii_case("zip"))
    {
        return Err("请选择 ZIP 插件包".into());
    }
    let metadata = fs::symlink_metadata(path).map_err(|error| error.to_string())?;
    if !metadata.file_type().is_file() || metadata.len() == 0 || metadata.len() > MAX_ARCHIVE_BYTES
    {
        return Err("插件 ZIP 文件类型或大小无效".into());
    }
    let file = fs::File::open(path).map_err(|error| error.to_string())?;
    let mut archive = crate::zip_archive::open(file).map_err(|_| "插件 ZIP 格式无效")?;
    if archive.len() < 2 || archive.len() > MAX_PLUGIN_FILES + 2 {
        return Err("插件 ZIP 文件数量无效".into());
    }
    let raw = {
        let entry = archive
            .by_name("plugin.json")
            .map_err(|_| "插件包缺少签名清单")?;
        if entry.size() > MAX_MANIFEST_BYTES as u64 {
            return Err("插件清单过大".into());
        }
        let mut bytes = Vec::new();
        entry
            .take(MAX_MANIFEST_BYTES as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(|error| error.to_string())?;
        bytes
    };
    let signature = {
        let entry = archive
            .by_name("plugin.sig")
            .map_err(|_| "插件包缺少签名")?;
        if entry.size() > MAX_SIGNATURE_BYTES as u64 {
            return Err("插件签名长度无效".into());
        }
        let mut signature = String::new();
        entry
            .take(MAX_SIGNATURE_BYTES as u64 + 1)
            .read_to_string(&mut signature)
            .map_err(|error| error.to_string())?;
        signature
    };
    let verified = verify_manifest(&raw, &signature, public)?;
    let mut expected = HashMap::new();
    expected.insert("plugin.json".to_string(), raw.len() as u64);
    expected.insert("plugin.sig".to_string(), signature.len() as u64);
    for (path, bytes) in verified.files {
        if expected.insert(path, bytes).is_some() {
            return Err("插件 ZIP 清单路径重复".into());
        }
    }
    if archive.len() != expected.len() {
        return Err("插件 ZIP 文件与签名清单不符".into());
    }
    let mut seen = HashSet::new();
    for index in 0..archive.len() {
        let entry = archive.by_index(index).map_err(|error| error.to_string())?;
        let name = entry
            .name()
            .map_err(|error| error.to_string())?
            .into_owned();
        if entry.is_dir() || !seen.insert(name.to_ascii_lowercase()) {
            return Err("插件 ZIP 存在目录或重复路径".into());
        }
        let expected_bytes = expected.get(&name).ok_or("插件 ZIP 包含清单之外的文件")?;
        if entry.size() != *expected_bytes
            || entry
                .unix_mode()
                .is_some_and(|mode| mode & 0o170000 == 0o120000)
        {
            return Err("插件 ZIP 文件大小或类型不符".into());
        }
    }
    Ok(verified.identity)
}

#[tauri::command]
pub(crate) async fn plugin_archive_inspect(path: String) -> Result<PluginArchiveIdentity, String> {
    let public = crate::aux_manifest::trusted_public_key()?;
    let path = PathBuf::from(path);
    tauri::async_runtime::spawn_blocking(move || inspect_plugin_archive_with_key(&path, &public))
        .await
        .map_err(|error| error.to_string())?
}

#[cfg(test)]
#[path = "../../test/rust/plugin_archive.rs"]
mod tests;
