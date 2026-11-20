//! 用途：以内容摘要固定整个实际 Mod 目录的只读身份。
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{fs, io::Read, path::Path};

/// 功能：串行散列所有顶层 PNG 与停用文件，记录链接但不跟随。入参：目录及取消检查。返回：目录摘要和文件证据。异常：读取失败、来源变化或取消。
pub(crate) fn capture(
    root: &Path,
    check: &impl Fn() -> Result<(), String>,
) -> Result<(String, Vec<Value>), String> {
    let mut entries = fs::read_dir(root)
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    entries.sort_by_key(|entry| entry.file_name());
    let mut files = Vec::new();
    for entry in entries {
        check()?;
        let name = entry
            .file_name()
            .into_string()
            .map_err(|_| "Mod 文件名不是有效文本")?;
        let lower = name.to_ascii_lowercase();
        if !lower.ends_with(".png") && !lower.ends_with(".png.disabled") {
            continue;
        }
        let meta = fs::symlink_metadata(entry.path()).map_err(|e| e.to_string())?;
        if meta.file_type().is_symlink() {
            files.push(json!({"name":name,"kind":"symlink","usable":false}));
            continue;
        }
        if !meta.is_file() {
            files.push(json!({"name":name,"kind":"non-file","usable":false}));
            continue;
        }
        let mut file = fs::File::open(entry.path()).map_err(|e| e.to_string())?;
        let mut hash = Sha256::new();
        let mut buffer = [0u8; 65536];
        let mut length = 0u64;
        loop {
            check()?;
            let size = file.read(&mut buffer).map_err(|e| e.to_string())?;
            if size == 0 {
                break;
            }
            hash.update(&buffer[..size]);
            length += size as u64;
        }
        let after = fs::symlink_metadata(entry.path()).map_err(|e| e.to_string())?;
        if after.file_type().is_symlink()
            || length != meta.len()
            || after.len() != meta.len()
            || after.modified().ok() != meta.modified().ok()
        {
            return Err("预览来源变化，请刷新后重试".into());
        }
        files.push(json!({"name":name,"bytes":length,"sha256":format!("{:x}",hash.finalize()),"enabled":lower.ends_with(".png"),"kind":"file"}));
    }
    let encoded = serde_json::to_vec(&files).map_err(|e| e.to_string())?;
    Ok((crate::mod_preview_snapshot::digest(&encoded), files))
}
