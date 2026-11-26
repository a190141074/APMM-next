//! 作品图片是独立内容块；只从明确附件清单读写，不扫描或重命名游戏 PNG。
use super::*;
use crate::*;
use base64::Engine;

fn image_path(hash: &str) -> Result<PathBuf, String> {
    if !valid_hash(hash) {
        return Err("作品图片摘要无效".into());
    }
    Ok(data_dir()
        .join("publication/images")
        .join(format!("{}.png", hash.to_ascii_lowercase())))
}

pub(crate) fn put_image(bytes: &[u8], name: &str) -> Result<PublicationImage, String> {
    let image = PublicationImage {
        name: name.into(),
        sha256: sha256_bytes(bytes),
        bytes: bytes.len() as u64,
    };
    validate_image(&image)?;
    crate::workshop::validate_png(bytes)?;
    let path = image_path(&image.sha256)?;
    ensure_dir(path.parent().ok_or("作品图片路径无效")?).map_err(|e| e.to_string())?;
    if !path.exists() {
        let pending = path.with_extension(format!("{}.pending", uuid::Uuid::new_v4()));
        let result = (|| {
            let mut file = fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&pending)
                .map_err(|e| e.to_string())?;
            file.write_all(bytes)
                .and_then(|_| file.sync_all())
                .map_err(|e| e.to_string())?;
            drop(file);
            fs::rename(&pending, &path).map_err(|e| e.to_string())
        })();
        if result.is_err() {
            let _ = fs::remove_file(&pending);
            if !path.exists() {
                result?;
            }
        }
    }
    read_image(&image)?;
    Ok(image)
}

pub(crate) fn read_image(image: &PublicationImage) -> Result<Vec<u8>, String> {
    validate_image(image)?;
    let path = image_path(&image.sha256)?;
    if fs::metadata(&path)
        .map_err(|_| "作品图片不存在，请重新导入原包或添加图片")?
        .len()
        != image.bytes
    {
        return Err("作品图片大小与清单不符".into());
    }
    let bytes = fs::read(&path).map_err(|_| "作品图片读取失败")?;
    if sha256_bytes(&bytes) != image.sha256.to_ascii_lowercase() {
        return Err("作品图片摘要不符".into());
    }
    crate::workshop::validate_png(&bytes)?;
    Ok(bytes)
}

/// 与作者封面使用相同的限制，始终生成独立副本，原图和游戏载荷保持原样。
pub(crate) fn prepare_image(path: &Path) -> Result<PublicationImage, String> {
    if fs::metadata(path).map_err(|_| "图片不存在")?.len() > 32 * 1024 * 1024 {
        return Err("预览源图过大".into());
    }
    let bytes = fs::read(path).map_err(|_| "图片读取失败")?;
    crate::workshop::validate_png(&bytes)?;
    let img = image::load_from_memory(&bytes)
        .map_err(|_| "图片解码失败")?
        .thumbnail(1280, 1280);
    let mut output = Cursor::new(Vec::new());
    img.write_to(&mut output, image::ImageFormat::Png)
        .map_err(|_| "预览生成失败")?;
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|name| crate::workshop::safe_source(name))
        .unwrap_or("preview.png");
    put_image(output.get_ref(), name)
}

#[tauri::command]
pub(crate) async fn publication_add_image(path: String) -> Result<PublicationImage, String> {
    tauri::async_runtime::spawn_blocking(move || prepare_image(Path::new(&path)))
        .await
        .map_err(|_| "作品图片处理任务中断")?
}

#[tauri::command]
pub(crate) async fn publication_image(sha256: String) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = image_path(&sha256)?;
        let size = fs::metadata(&path).map_err(|_| "作品图片不存在")?.len();
        let bytes = read_image(&PublicationImage {
            name: "preview.png".into(),
            sha256,
            bytes: size,
        })?;
        Ok(format!(
            "data:image/png;base64,{}",
            base64::engine::general_purpose::STANDARD.encode(bytes)
        ))
    })
    .await
    .map_err(|_| "作品图片读取任务中断")?
}
