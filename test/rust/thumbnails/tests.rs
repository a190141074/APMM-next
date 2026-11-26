use super::*;
#[test]
fn thumbnail_cancelled_waiter_keeps_quota_until_blocking_decode_finishes() {
    let root = crate::staging::create("thumbnail-cancel-test").unwrap();
    let source = root.join("source.png");
    image::RgbaImage::new(16, 16).save(&source).unwrap();
    let cache = root.join("cache");
    let target = cache.join(format!("{}-384-v1.png", sha256_file(&source).unwrap()));
    let lane = Arc::new(tokio::sync::Semaphore::new(1));
    let runtime = tokio::runtime::Runtime::new().unwrap();
    let generation = generation_lane().lock().unwrap();
    let first = runtime.spawn(load_cached(lane.clone(), source, cache));
    runtime.block_on(async {
        tokio::time::timeout(std::time::Duration::from_secs(2), async {
            while lane.available_permits() != 0 {
                tokio::task::yield_now().await;
            }
        })
        .await
        .unwrap();
    });
    first.abort();
    let _ = runtime.block_on(first);
    let retained = lane.available_permits() == 0;
    drop(generation);
    runtime.block_on(async {
        tokio::time::timeout(std::time::Duration::from_secs(2), async {
            while !target.exists() {
                tokio::time::sleep(std::time::Duration::from_millis(10)).await;
            }
            let _done = lane.clone().acquire_owned().await.unwrap();
        })
        .await
        .unwrap();
    });
    assert!(retained, "取消等待不能在阻塞解码仍运行时归还配额");
    crate::staging::remove(root).unwrap();
}
#[test]
fn cache_preserves_source_alpha_and_uses_new_identity_after_source_change() {
    let root = crate::staging::create("thumbnail-test").unwrap();
    let source = root.join("original.png");
    let pixels = image::RgbaImage::from_fn(800, 400, |x, _| {
        image::Rgba([23, 45, 67, if x < 400 { 0 } else { 255 }])
    });
    pixels.save(&source).unwrap();
    let before = sha256_file(&source).unwrap();
    let cache = root.join("cache");
    let png = generate(&source, &cache).unwrap();
    let decoded = image::load_from_memory(&png).unwrap().to_rgba8();
    assert_eq!(decoded.dimensions(), (384, 192));
    assert_eq!(decoded.get_pixel(0, 0)[3], 0);
    assert_eq!(decoded.get_pixel(383, 0)[3], 255);
    assert_eq!(sha256_file(&source).unwrap(), before);
    assert_eq!(generate(&source, &cache).unwrap(), png);
    image::RgbaImage::new(16, 16).save(&source).unwrap();
    assert_ne!(generate(&source, &cache).unwrap(), png);
    assert_eq!(fs::read_dir(cache).unwrap().count(), 2);
    crate::staging::remove(root).unwrap();
}

// 仅记录真实生成路径进入 SHA 的次数，按测试独占的源路径隔离并行用例。
fn source_read_counts() -> &'static Mutex<HashMap<PathBuf, Arc<std::sync::atomic::AtomicUsize>>> {
    static COUNTS: OnceLock<Mutex<HashMap<PathBuf, Arc<std::sync::atomic::AtomicUsize>>>> =
        OnceLock::new();
    COUNTS.get_or_init(|| Mutex::new(HashMap::new()))
}

pub(super) fn record_source_read(source: &Path) {
    if let Some(count) = source_read_counts().lock().unwrap().get(source) {
        count.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    }
}

struct SourceReadCounter {
    source: PathBuf,
    count: Arc<std::sync::atomic::AtomicUsize>,
}

impl SourceReadCounter {
    fn new(source: &Path) -> Self {
        let count = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        assert!(source_read_counts()
            .lock()
            .unwrap()
            .insert(source.to_path_buf(), count.clone())
            .is_none());
        Self {
            source: source.to_path_buf(),
            count,
        }
    }

    fn reads(&self) -> usize {
        self.count.load(std::sync::atomic::Ordering::SeqCst)
    }
}

impl Drop for SourceReadCounter {
    fn drop(&mut self) {
        source_read_counts().lock().unwrap().remove(&self.source);
    }
}

async fn wait_for_queued_receivers(key: &ThumbnailKey, count: usize) {
    tokio::time::timeout(std::time::Duration::from_secs(2), async {
        loop {
            let ready = queued_requests()
                .lock()
                .unwrap()
                .get(key)
                .is_some_and(|batch| batch.result.receiver_count() == count);
            if ready {
                return;
            }
            tokio::task::yield_now().await;
        }
    })
    .await
    .unwrap();
}

#[test]
fn queued_same_source_requests_share_one_result_before_read_starts() {
    let root = crate::staging::create("thumbnail-shared-test").unwrap();
    let source = root.join("source.png");
    image::RgbaImage::new(64, 32).save(&source).unwrap();
    let reads = SourceReadCounter::new(&source);
    let cache = root.join("cache");
    let key = (source.clone(), cache.clone());
    let lane = Arc::new(tokio::sync::Semaphore::new(1));
    let runtime = tokio::runtime::Runtime::new().unwrap();
    runtime.block_on(async {
        let held = lane.clone().acquire_owned().await.unwrap();
        let mut waiters = Vec::new();
        for _ in 0..12 {
            waiters.push(tokio::spawn(load_shared(
                lane.clone(),
                source.clone(),
                cache.clone(),
            )));
        }
        wait_for_queued_receivers(&key, 12).await;
        drop(held);
        let mut results = Vec::new();
        for waiter in waiters {
            results.push(waiter.await.unwrap().unwrap());
        }
        assert!(results
            .iter()
            .all(|result| Arc::ptr_eq(result, &results[0])));
        assert_eq!(reads.reads(), 1, "十二个同源排队请求应只进入一次读源");
        assert!(!queued_requests().lock().unwrap().contains_key(&key));
        let later = load_shared(lane.clone(), source.clone(), cache.clone())
            .await
            .unwrap();
        assert!(
            !Arc::ptr_eq(&later, &results[0]),
            "完成的结果不得跨批次复用"
        );
        assert_eq!(*later, *results[0]);
        assert_eq!(reads.reads(), 2, "后一批次仍须重新读源校验");
    });
    assert_eq!(fs::read_dir(&cache).unwrap().count(), 1);
    crate::staging::remove(root).unwrap();
}

#[test]
fn read_start_closes_batch_and_its_drop_preserves_the_next_batch() {
    let root = crate::staging::create("thumbnail-boundary-test").unwrap();
    let source = root.join("source.png");
    image::RgbaImage::new(16, 16).save(&source).unwrap();
    let cache = root.join("cache");
    let key = (source.clone(), cache.clone());
    let (_first_receiver, first) = join_queue(key.clone()).unwrap();
    let first = first.unwrap();
    let mut next = None;
    generate_with_start(&source, &cache, || {
        first.close();
        assert!(!queued_requests().lock().unwrap().contains_key(&key));
        let (_receiver, request) = join_queue(key.clone()).unwrap();
        next = Some((_receiver, request.unwrap()));
    })
    .unwrap();
    let (_next_receiver, next) = next.unwrap();
    assert!(!Arc::ptr_eq(&first.batch, &next.batch));
    drop(first);
    let (_receiver, joined) = join_queue(key.clone()).unwrap();
    assert!(joined.is_none(), "旧批次结束不能误删后来排队的批次");
    drop(next);
    assert!(!queued_requests().lock().unwrap().contains_key(&key));
    crate::staging::remove(root).unwrap();
}

#[test]
fn failed_shared_batch_is_removed_and_source_can_be_retried() {
    let root = crate::staging::create("thumbnail-retry-test").unwrap();
    let source = root.join("source.png");
    let cache = root.join("cache");
    let key = (source.clone(), cache.clone());
    let lane = Arc::new(tokio::sync::Semaphore::new(1));
    let runtime = tokio::runtime::Runtime::new().unwrap();
    runtime.block_on(async {
        let held = lane.clone().acquire_owned().await.unwrap();
        let mut waiters = Vec::new();
        for _ in 0..4 {
            waiters.push(tokio::spawn(load_shared(
                lane.clone(),
                source.clone(),
                cache.clone(),
            )));
        }
        wait_for_queued_receivers(&key, 4).await;
        drop(held);
        let mut errors = Vec::new();
        for waiter in waiters {
            errors.push(waiter.await.unwrap().unwrap_err());
        }
        assert!(errors.iter().all(|error| error == &errors[0]));
        assert!(!queued_requests().lock().unwrap().contains_key(&key));
        image::RgbaImage::new(16, 16).save(&source).unwrap();
        assert!(load_shared(lane, source, cache).await.is_ok());
    });
    crate::staging::remove(root).unwrap();
}

#[test]
fn new_request_rehashes_source_even_with_same_size_and_modified_time() {
    let root = crate::staging::create("thumbnail-rehash-test").unwrap();
    let source = root.join("source.png");
    let cache = root.join("cache");
    image::RgbaImage::new(16, 16).save(&source).unwrap();
    let mut bytes = fs::read(&source).unwrap();
    // PNG 结束块后的等长附加字节不改变画面，但必须改变内容寻址缓存身份。
    bytes.extend_from_slice(&[0; 8]);
    fs::write(&source, &bytes).unwrap();
    let before = fs::metadata(&source).unwrap();
    let first_hash = sha256_file(&source).unwrap();
    let runtime = tokio::runtime::Runtime::new().unwrap();
    let lane = Arc::new(tokio::sync::Semaphore::new(1));
    let first = runtime
        .block_on(load_cached(lane.clone(), source.clone(), cache.clone()))
        .unwrap();
    *bytes.last_mut().unwrap() = 1;
    fs::write(&source, &bytes).unwrap();
    fs::File::options()
        .write(true)
        .open(&source)
        .unwrap()
        .set_times(fs::FileTimes::new().set_modified(before.modified().unwrap()))
        .unwrap();
    let after = fs::metadata(&source).unwrap();
    assert_eq!(before.len(), after.len());
    assert_eq!(before.modified().unwrap(), after.modified().unwrap());
    assert_ne!(first_hash, sha256_file(&source).unwrap());
    let second = runtime
        .block_on(load_cached(lane, source, cache.clone()))
        .unwrap();
    assert_eq!(first, second, "附加字节变化不应改变缩略图像素");
    assert_eq!(
        fs::read_dir(cache).unwrap().count(),
        2,
        "每批次仍须完整 SHA 校验"
    );
    crate::staging::remove(root).unwrap();
}

#[test]
fn all_queued_waiters_cancel_before_quota_without_reading_the_source() {
    let root = crate::staging::create("thumbnail-all-cancel-test").unwrap();
    let source = root.join("source.png");
    image::RgbaImage::new(16, 16).save(&source).unwrap();
    let reads = SourceReadCounter::new(&source);
    let cache = root.join("cache");
    let key = (source.clone(), cache.clone());
    let lane = Arc::new(tokio::sync::Semaphore::new(1));
    let runtime = tokio::runtime::Runtime::new().unwrap();
    runtime.block_on(async {
        let held = lane.clone().acquire_owned().await.unwrap();
        let mut waiters = Vec::new();
        for _ in 0..4 {
            waiters.push(tokio::spawn(load_shared(
                lane.clone(),
                source.clone(),
                cache.clone(),
            )));
        }
        wait_for_queued_receivers(&key, 4).await;
        for waiter in &waiters {
            waiter.abort();
        }
        for waiter in waiters {
            assert!(waiter.await.unwrap_err().is_cancelled());
        }
        // 唯一配额仍由测试持有：后台必须自行撤回，不能等到放行后才清理。
        tokio::time::timeout(std::time::Duration::from_secs(2), async {
            while queued_requests().lock().unwrap().contains_key(&key) {
                tokio::task::yield_now().await;
            }
        })
        .await
        .unwrap();
        assert_eq!(reads.reads(), 0);
        assert!(!cache.exists());
        drop(held);
        let done = tokio::time::timeout(
            std::time::Duration::from_secs(2),
            lane.clone().acquire_owned(),
        )
        .await
        .unwrap()
        .unwrap();
        assert_eq!(reads.reads(), 0, "全部排队等待者取消后不得读源");
        assert!(!cache.exists());
        drop(done);
        assert_eq!(lane.available_permits(), 1);
    });
    crate::staging::remove(root).unwrap();
}

#[test]
fn cancelled_batch_cannot_be_revived_or_remove_a_later_batch() {
    let root = crate::staging::create("thumbnail-cancel-identity-test").unwrap();
    let key = (root.join("source.png"), root.join("cache"));
    let (receiver, first) = join_queue(key.clone()).unwrap();
    let first = first.unwrap();
    drop(receiver);
    let (_receiver, next) = join_queue(key.clone()).unwrap();
    let next = next.expect("无人批次必须使用新身份重排");
    assert!(!Arc::ptr_eq(&first.batch, &next.batch));
    drop(first);
    assert!(Arc::ptr_eq(
        queued_requests().lock().unwrap().get(&key).unwrap(),
        &next.batch,
    ));
    drop(next);
    assert!(!queued_requests().lock().unwrap().contains_key(&key));
    crate::staging::remove(root).unwrap();
}

#[test]
fn cancelling_the_first_queued_waiter_keeps_the_other_waiter_alive() {
    let root = crate::staging::create("thumbnail-shared-cancel-test").unwrap();
    let source = root.join("source.png");
    image::RgbaImage::new(16, 16).save(&source).unwrap();
    let reads = SourceReadCounter::new(&source);
    let cache = root.join("cache");
    let key = (source.clone(), cache.clone());
    let lane = Arc::new(tokio::sync::Semaphore::new(1));
    let runtime = tokio::runtime::Runtime::new().unwrap();
    runtime.block_on(async {
        let held = lane.clone().acquire_owned().await.unwrap();
        let first = tokio::spawn(load_shared(lane.clone(), source.clone(), cache.clone()));
        wait_for_queued_receivers(&key, 1).await;
        let second = tokio::spawn(load_shared(lane.clone(), source.clone(), cache.clone()));
        wait_for_queued_receivers(&key, 2).await;
        first.abort();
        assert!(first.await.unwrap_err().is_cancelled());
        wait_for_queued_receivers(&key, 1).await;
        assert_eq!(reads.reads(), 0);
        drop(held);
        let png = second.await.unwrap().unwrap();
        assert_eq!(image::load_from_memory(&png).unwrap().width(), 384);
        assert_eq!(reads.reads(), 1, "剩余等待者应正常完成一次读源");
        assert_eq!(lane.available_permits(), 1);
        assert!(!queued_requests().lock().unwrap().contains_key(&key));
    });
    crate::staging::remove(root).unwrap();
}

#[test]
fn closed_quota_removes_queued_batch_without_reading_the_source() {
    let root = crate::staging::create("thumbnail-closed-quota-test").unwrap();
    let source = root.join("source.png");
    image::RgbaImage::new(16, 16).save(&source).unwrap();
    let reads = SourceReadCounter::new(&source);
    let cache = root.join("cache");
    let key = (source.clone(), cache.clone());
    let lane = Arc::new(tokio::sync::Semaphore::new(1));
    lane.close();
    let runtime = tokio::runtime::Runtime::new().unwrap();
    assert!(runtime
        .block_on(load_shared(lane, source, cache.clone()))
        .is_err());
    assert_eq!(reads.reads(), 0, "关闭配额不得尝试读源");
    assert!(!queued_requests().lock().unwrap().contains_key(&key));
    assert!(!cache.exists());
    crate::staging::remove(root).unwrap();
}
