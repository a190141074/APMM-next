//! 用途：只读枚举实际应用文件并验证当前页面图片。
use image::GenericImageView;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::fs;
use std::io::{Cursor, Read};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

pub(crate) const MAX_PNG_BYTES: u64 = 32 * 1024 * 1024;
pub(crate) type DiskIndex = BTreeMap<String, Vec<PathBuf>>;

/// 功能：枚举游戏读取的顶层 PNG，不跟随文件链接。入参：目录和完整槽位识别器。返回：索引及未匹配文件名。异常：目录不可读。
pub(crate) fn index(
    root: &Path,
    identify: impl Fn(&str) -> Option<String>,
) -> Result<(DiskIndex, Vec<String>), String> {
    let mut indexed = BTreeMap::new();
    let mut unknown = Vec::new();
    for entry in fs::read_dir(root).map_err(|e| format!("Mod 目录不可读：{e}"))? {
        let entry = entry.map_err(|e| e.to_string())?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let normal = if name.to_ascii_lowercase().ends_with(".disabled") {
            &name[..name.len() - 9]
        } else {
            &name
        };
        if !normal.to_ascii_lowercase().ends_with(".png") {
            continue;
        }
        let stem = &normal[..normal.len() - 4];
        if entry.file_type().map_err(|e| e.to_string())?.is_symlink() {
            unknown.push(name);
            continue;
        }
        if !entry.file_type().map_err(|e| e.to_string())?.is_file() {
            continue;
        }
        match identify(stem).filter(|canonical| canonical == stem) {
            Some(canonical) => indexed
                .entry(canonical)
                .or_insert_with(Vec::new)
                .push(entry.path()),
            None => unknown.push(name),
        }
    }
    for paths in indexed.values_mut() {
        paths.sort();
    }
    unknown.sort();
    Ok((indexed, unknown))
}

/// 功能：生成目录文件身份供提交前复核。入参：索引。返回：文件名、大小和修改时间。异常：文件消失。
pub(crate) fn signature(index: &DiskIndex) -> Result<Vec<(PathBuf, u64, SystemTime)>, String> {
    index
        .values()
        .flatten()
        .map(|p| {
            let m = fs::metadata(p).map_err(|e| e.to_string())?;
            Ok((p.clone(), m.len(), m.modified().map_err(|e| e.to_string())?))
        })
        .collect()
}

/// 功能：计算固定字节的 SHA256。入参：字节。返回：小写摘要。异常：无。
pub(crate) fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}

/// 功能：读取及解码单张有界 PNG，并拒绝读取期间变化。入参：文件和取消检查。返回：固定字节及尺寸。异常：路径、格式、预算、取消或来源变化。
pub(crate) fn read_png(
    path: &Path,
    checkpoint: &impl Fn() -> Result<(), String>,
) -> Result<(Vec<u8>, u32, u32), String> {
    checkpoint()?;
    if fs::symlink_metadata(path)
        .map_err(|e| e.to_string())?
        .file_type()
        .is_symlink()
    {
        return Err("图片链接不允许作为实际应用来源".into());
    }
    let before = fs::metadata(path).map_err(|e| e.to_string())?;
    if before.len() > MAX_PNG_BYTES {
        return Err("图片超过 32 MiB 读取限制".into());
    }
    let mut file = fs::File::open(path).map_err(|e| e.to_string())?;
    let mut bytes = Vec::new();
    let mut buffer = [0u8; 65536];
    loop {
        checkpoint()?;
        let n = file.read(&mut buffer).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        if bytes.len() as u64 + n as u64 > MAX_PNG_BYTES {
            return Err("图片在读取期间超过预算".into());
        }
        bytes.extend_from_slice(&buffer[..n]);
    }
    let after = fs::metadata(path).map_err(|e| e.to_string())?;
    if before.len() != after.len()
        || before.modified().ok() != after.modified().ok()
        || after.len() != bytes.len() as u64
    {
        return Err("预览来源变化，请刷新后重试".into());
    }
    let mut reader = image::ImageReader::with_format(Cursor::new(&bytes), image::ImageFormat::Png);
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(8192);
    limits.max_image_height = Some(8192);
    limits.max_alloc = Some(128 * 1024 * 1024);
    reader.limits(limits);
    let decoded = reader.decode().map_err(|e| format!("PNG 无法解码：{e}"))?;
    let size = decoded.dimensions();
    checkpoint()?;
    Ok((bytes, size.0, size.1))
}

/// 功能：为一个完整槽位确定当前状态。入参：槽位、索引、库中哈希及取消检查。返回：状态与可用固定图片。异常：取消。
pub(crate) fn observe(
    canonical: &str,
    index: &DiskIndex,
    expected: Option<&str>,
    checkpoint: &impl Fn() -> Result<(), String>,
) -> Result<(Value, Option<Vec<u8>>), String> {
    checkpoint()?;
    let paths = index.get(canonical).cloned().unwrap_or_default();
    let names: Vec<_> = paths
        .iter()
        .filter_map(|p| p.file_name())
        .map(|s| s.to_string_lossy().into_owned())
        .collect();
    let enabled: Vec<_> = paths.iter().filter(|p| !is_disabled(p)).collect();
    let mut row = json!({"canonical":canonical,"files":names,"status":"original","issues":[],"enabledCount":enabled.len(),"disabledCount":paths.len()-enabled.len()});
    let issue = if paths.is_empty() {
        expected.map(|_| "库记录仍有 activeHash，但磁盘没有启用文件")
    } else if enabled.len() > 1 {
        row["status"] = json!("ambiguous");
        Some("同槽位存在多个文件，未猜测游戏的读取顺序")
    } else if enabled.is_empty() {
        row["status"] = json!("disabled");
        None
    } else {
        match read_png(enabled[0], checkpoint) {
            Ok((bytes, width, height)) => {
                let hash = digest(&bytes);
                row["status"] = json!("applied");
                row["hash"] = json!(hash);
                row["width"] = json!(width);
                row["height"] = json!(height);
                if expected.is_some_and(|h| h != hash) {
                    row["issues"] = json!(["实际文件与库内 activeHash 不同，已按实际文件预览"]);
                }
                return Ok((row, Some(bytes)));
            }
            Err(error) => {
                checkpoint()?;
                if error.contains("来源变化") {
                    return Err(error);
                }
                row["status"] = json!("invalid");
                row["issues"] = json!([format!("{error}；显示原版回退，不代表 Mod 生效")]);
                return Ok((row, None));
            }
        }
    };
    if let Some(message) = issue {
        row["issues"] = json!([message]);
    }
    Ok((row, None))
}

/// 功能：提交前重新核对已读取启用图片的内容哈希，防止同尺寸同时间戳篡改。入参：索引、观察记录和取消检查。返回：无。异常：来源变化、取消或读取预算。
pub(crate) fn verify_hashes(
    index: &DiskIndex,
    rows: &[Value],
    checkpoint: &impl Fn() -> Result<(), String>,
) -> Result<(), String> {
    for row in rows
        .iter()
        .filter(|row| row["status"] == "applied" || row["status"] == "temporary")
    {
        checkpoint()?;
        let slot = row["canonical"].as_str().ok_or("观察记录缺少槽位")?;
        let paths: Vec<_> = index
            .get(slot)
            .ok_or("预览来源变化，请刷新后重试")?
            .iter()
            .filter(|p| !is_disabled(p))
            .collect();
        if paths.len() != 1 {
            return Err("预览来源变化，请刷新后重试".into());
        }
        let (bytes, _, _) = read_png(paths[0], checkpoint).map_err(|error| {
            if error.contains("取消") {
                error
            } else {
                "预览来源变化，请刷新后重试".into()
            }
        })?;
        if Some(digest(&bytes).as_str()) != row["hash"].as_str() {
            return Err("预览来源变化，请刷新后重试".into());
        }
    }
    Ok(())
}

/// 功能：统一识别停用后缀，不将停用文件算作当前应用候选。入参：路径。返回：是否停用。异常：无。
pub(crate) fn is_disabled(path: &Path) -> bool {
    path.to_string_lossy()
        .to_ascii_lowercase()
        .ends_with(".disabled")
}
