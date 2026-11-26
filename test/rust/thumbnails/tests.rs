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
                while lane.available_permits() != 0 { tokio::task::yield_now().await; }
            }).await.unwrap();
        });
        first.abort();
        let _ = runtime.block_on(first);
        let retained = lane.available_permits() == 0;
        drop(generation);
        runtime.block_on(async {
            tokio::time::timeout(std::time::Duration::from_secs(2), async {
                while !target.exists() { tokio::time::sleep(std::time::Duration::from_millis(10)).await; }
                let _done = lane.clone().acquire_owned().await.unwrap();
            }).await.unwrap();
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
