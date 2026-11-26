//! 只读原图生成独立缩略图；缓存按内容摘要和解码版本隔离，不修改导出或应用载荷。
use crate::*;
use std::sync::OnceLock;

pub async fn load(source: PathBuf) -> Result<Vec<u8>, String> {
    static LANE: OnceLock<Arc<tokio::sync::Semaphore>> = OnceLock::new();
    let lane = LANE
        .get_or_init(|| Arc::new(tokio::sync::Semaphore::new(1)))
        .clone();
    load_cached(lane, source, data_dir().join("cache/thumbnails")).await
}

async fn load_cached(lane: Arc<tokio::sync::Semaphore>, source: PathBuf, cache: PathBuf) -> Result<Vec<u8>, String> {
    let permit = lane
        .acquire_owned()
        .await
        .map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        // 等待者取消不代表阻塞解码停止；配额必须随真正的任务结束才释放。
        let _permit = permit;
        generate(&source, &cache)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn generation_lane() -> &'static Mutex<()> {
    static LANE: OnceLock<Mutex<()>> = OnceLock::new();
    LANE.get_or_init(|| Mutex::new(()))
}

fn generate(source: &Path, cache: &Path) -> Result<Vec<u8>, String> {
    let _guard = generation_lane()
        .lock()
        .map_err(|_| "缩略图生成锁不可用")?;
    let hash = sha256_file(source)?;
    let target = cache.join(format!("{hash}-384-v1.png"));
    if let Ok(bytes) = fs::read(&target) {
        if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
            return Ok(bytes);
        }
    }
    let mut reader = image::ImageReader::open(source)
        .map_err(|e| e.to_string())?
        .with_guessed_format()
        .map_err(|e| e.to_string())?;
    let mut limits = image::Limits::default();
    limits.max_image_width = Some(16384);
    limits.max_image_height = Some(16384);
    limits.max_alloc = Some(256 * 1024 * 1024);
    reader.limits(limits);
    let decoded = reader.decode().map_err(|e| e.to_string())?;
    let thumbnail = decoded.thumbnail(384, 384);
    let mut output = Cursor::new(Vec::new());
    thumbnail
        .write_to(&mut output, image::ImageFormat::Png)
        .map_err(|e| e.to_string())?;
    let bytes = output.into_inner();
    ensure_dir(cache).map_err(|e| e.to_string())?;
    let pending = target.with_extension("png.pending");
    fs::write(&pending, &bytes).map_err(|e| e.to_string())?;
    fs::rename(&pending, &target).map_err(|e| e.to_string())?;
    Ok(bytes)
}

#[cfg(test)]
#[path = "../../test/rust/thumbnails/tests.rs"]
mod tests;
