//! 裁切工具的本机 PNG 读写边界；页面只可读取用户选中的图片并导出 PNG。
use base64::Engine;
use serde_json::{json, Value};
use std::fs;
use std::io::Cursor;
use std::path::{Path, PathBuf};

const MAX_IMAGE_BYTES: u64 = 32 * 1024 * 1024;

fn decode_png(bytes: &[u8]) -> Result<(u32, u32), String> {
    if bytes.len() as u64 > MAX_IMAGE_BYTES || !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Err("只支持不超过 32 MiB 的 PNG 图片".into());
    }
    let mut reader = image::ImageReader::with_format(Cursor::new(bytes), image::ImageFormat::Png);
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(16384);
    limits.max_image_height = Some(16384);
    limits.max_alloc = Some(256 * 1024 * 1024);
    reader.limits(limits);
    let decoded = reader.decode().map_err(|error| format!("PNG 无法解码：{error}"))?;
    Ok((decoded.width(), decoded.height()))
}

fn read_selected_png(path: &Path) -> Result<Value, String> {
    if !path.is_absolute()
        || !path
            .extension()
            .and_then(|value| value.to_str())
            .is_some_and(|extension| extension.eq_ignore_ascii_case("png"))
    {
        return Err("请选择 PNG 图片文件".into());
    }
    let metadata = fs::symlink_metadata(path).map_err(|error| error.to_string())?;
    if !metadata.is_file() || metadata.file_type().is_symlink() || metadata.len() > MAX_IMAGE_BYTES {
        return Err("图片文件类型或大小无效".into());
    }
    let bytes = fs::read(path).map_err(|error| error.to_string())?;
    let (width, height) = decode_png(&bytes)?;
    let name = path.file_name().and_then(|value| value.to_str()).unwrap_or("image.png");
    Ok(json!({
        "dataUrl": format!("data:image/png;base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes)),
        "width": width,
        "height": height,
        "name": name,
    }))
}

/// 在后台读取已由图片选择器选定的 PNG，先按尺寸和解码内存限制校验再返回预览数据。
#[tauri::command(rename_all = "camelCase")]
pub async fn crop_tool_read_image(path: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || read_selected_png(Path::new(&path)))
        .await
        .map_err(|error| error.to_string())?
}

/// 将页面生成的 PNG 保存到用户通过系统保存对话框选定的路径。
#[tauri::command(rename_all = "camelCase")]
pub async fn crop_tool_write_png(path: String, png_base64: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let destination = PathBuf::from(&path);
        if !destination.is_absolute()
            || !destination
                .extension()
                .and_then(|value| value.to_str())
                .is_some_and(|extension| extension.eq_ignore_ascii_case("png"))
        {
            return Err("请选择 PNG 输出路径".into());
        }
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(png_base64.as_bytes())
            .map_err(|error| error.to_string())?;
        let (width, height) = decode_png(&bytes)?;
        if let Ok(metadata) = fs::symlink_metadata(&destination) {
            if metadata.file_type().is_symlink() || !metadata.is_file() {
                return Err("输出目标必须是普通文件".into());
            }
        }
        fs::write(&destination, &bytes).map_err(|error| error.to_string())?;
        Ok(json!({ "path": path, "width": width, "height": height, "bytes": bytes.len() }))
    })
    .await
    .map_err(|error| error.to_string())?
}

fn validate_png_payload(bytes: &[u8]) -> Result<(u32, u32), String> {
    decode_png(bytes)
}

#[cfg(test)]
#[path = "../../test/rust/crop_tool.rs"]
mod tests;
