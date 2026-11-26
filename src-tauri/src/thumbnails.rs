//! 只读原图生成独立缩略图；缓存按内容摘要和解码版本隔离，不修改导出或应用载荷。
use crate::*;
use std::future::Future;
use std::sync::OnceLock;
use std::task::Poll;

type ThumbnailResult = Result<Arc<Vec<u8>>, String>;
type ThumbnailKey = (PathBuf, PathBuf);

struct ThumbnailReceiver {
    result: tokio::sync::watch::Receiver<Option<ThumbnailResult>>,
    batch: Arc<QueuedThumbnail>,
}

impl Drop for ThumbnailReceiver {
    fn drop(&mut self) {
        if let Ok(mut waiters) = self.batch.waiters.lock() {
            *waiters -= 1;
        }
    }
}

struct QueuedThumbnail {
    result: tokio::sync::watch::Sender<Option<ThumbnailResult>>,
    waiters: Mutex<usize>,
}

struct QueuedRequest {
    key: ThumbnailKey,
    batch: Arc<QueuedThumbnail>,
}

fn queued_requests() -> &'static Mutex<HashMap<ThumbnailKey, Arc<QueuedThumbnail>>> {
    static QUEUED: OnceLock<Mutex<HashMap<ThumbnailKey, Arc<QueuedThumbnail>>>> = OnceLock::new();
    QUEUED.get_or_init(|| Mutex::new(HashMap::new()))
}

impl QueuedRequest {
    fn close(&self) {
        if let Ok(mut queued) = queued_requests().lock() {
            if queued
                .get(&self.key)
                .is_some_and(|batch| Arc::ptr_eq(batch, &self.batch))
            {
                queued.remove(&self.key);
            }
        }
    }
}

impl Drop for QueuedRequest {
    fn drop(&mut self) {
        // 失败或任务退出也要撤下本批次，但不能误删读源开始后排入的新批次。
        self.close();
    }
}

fn join_queue(key: ThumbnailKey) -> Result<(ThumbnailReceiver, Option<QueuedRequest>), String> {
    let mut queued = queued_requests()
        .lock()
        .map_err(|_| "缩略图请求锁不可用")?;
    if let Some(batch) = queued.get(&key) {
        let mut waiters = batch.waiters.lock().map_err(|_| "缩略图等待者锁不可用")?;
        // 零等待者批次已撤回；后到请求建立新身份，不能复活旧任务。
        if *waiters != 0 {
            *waiters += 1;
            return Ok((
                ThumbnailReceiver {
                    result: batch.result.subscribe(),
                    batch: batch.clone(),
                },
                None,
            ));
        }
    }
    let (result, receiver) = tokio::sync::watch::channel(None);
    let batch = Arc::new(QueuedThumbnail {
        result,
        waiters: Mutex::new(1),
    });
    queued.insert(key.clone(), batch.clone());
    Ok((
        ThumbnailReceiver {
            result: receiver,
            batch: batch.clone(),
        },
        Some(QueuedRequest { key, batch }),
    ))
}

async fn acquire_while_observed(
    lane: Arc<tokio::sync::Semaphore>,
    batch: &QueuedThumbnail,
) -> Result<Option<tokio::sync::OwnedSemaphorePermit>, String> {
    let mut acquire = std::pin::pin!(lane.acquire_owned());
    let mut closed = std::pin::pin!(batch.result.closed());
    std::future::poll_fn(|cx| {
        // 加入、退出和取得配额共用等待者锁，避免检查人数后才取得配额的取消竞态。
        let waiters = match batch.waiters.lock() {
            Ok(waiters) => waiters,
            Err(_) => return Poll::Ready(Err("缩略图等待者锁不可用".into())),
        };
        if *waiters == 0 {
            return Poll::Ready(Ok(None));
        }
        // 最后一个 receiver 析构会唤醒排队任务；无需新增 Tokio macros 特性。
        let _ = closed.as_mut().poll(cx);
        acquire
            .as_mut()
            .poll(cx)
            .map(|result| result.map(Some).map_err(|error| error.to_string()))
    })
    .await
}

pub async fn load(source: PathBuf) -> Result<Vec<u8>, String> {
    static LANE: OnceLock<Arc<tokio::sync::Semaphore>> = OnceLock::new();
    let lane = LANE
        .get_or_init(|| Arc::new(tokio::sync::Semaphore::new(1)))
        .clone();
    load_cached(lane, source, data_dir().join("cache/thumbnails")).await
}

async fn load_cached(
    lane: Arc<tokio::sync::Semaphore>,
    source: PathBuf,
    cache: PathBuf,
) -> Result<Vec<u8>, String> {
    load_shared(lane, source, cache)
        .await
        .map(|bytes| (*bytes).clone())
}

async fn load_shared(
    lane: Arc<tokio::sync::Semaphore>,
    source: PathBuf,
    cache: PathBuf,
) -> ThumbnailResult {
    let (mut receiver, request) = join_queue((source.clone(), cache.clone()))?;
    if let Some(request) = request {
        let sender = request.batch.result.clone();
        // 全部等待者在配额前退出则撤回；配额取得后仍由阻塞闭包持有至真正结束。
        tauri::async_runtime::spawn(async move {
            let result = async {
                let Some(permit) = acquire_while_observed(lane, &request.batch).await? else {
                    return Err("缩略图请求已取消".into());
                };
                tauri::async_runtime::spawn_blocking(move || {
                    let _permit = permit;
                    generate_with_start(&source, &cache, || request.close())
                })
                .await
                .map_err(|e| e.to_string())?
            }
            .await;
            let _ = sender.send(Some(result.map(Arc::new)));
        });
    }
    loop {
        let ready = receiver.result.borrow().clone();
        if let Some(result) = ready {
            return result;
        }
        receiver.result.changed().await.map_err(|e| e.to_string())?;
    }
}

fn generation_lane() -> &'static Mutex<()> {
    static LANE: OnceLock<Mutex<()>> = OnceLock::new();
    LANE.get_or_init(|| Mutex::new(()))
}

#[cfg(test)]
fn generate(source: &Path, cache: &Path) -> Result<Vec<u8>, String> {
    generate_with_start(source, cache, || {})
}

fn generate_with_start(
    source: &Path,
    cache: &Path,
    on_start: impl FnOnce(),
) -> Result<Vec<u8>, String> {
    let _guard = generation_lane()
        .lock()
        .map_err(|_| "缩略图生成锁不可用")?;
    // 只合并读源前已到达的请求。此后立即撤下批次，后到请求必须重新完整校验。
    on_start();
    #[cfg(test)]
    tests::record_source_read(source);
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
