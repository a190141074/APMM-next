// 验证安装所需载荷与后台完整缓存的边界，测试不访问网络或玩家目录。
// 修改日期：2026-12-08。以无窗口 Tauri 宿主验证文件提交、缓存失败隔离与任务生命周期。
// Modified by OpenAI - 2026-12-10。未安装渠道的缓存成功不得返回安装目录诊断。
use super::*;

#[test]
fn background_cache_succeeds_without_game_directories_or_install_diagnostics() {
    use std::sync::{Arc, Mutex};
    use tauri::Manager;
    let root = crate::staging::root().join(format!("apx-cache-scope-{}", uuid::Uuid::new_v4()));
    let previous = std::env::var_os("ASTRAL_DEV_DATA_DIR");
    std::env::set_var("ASTRAL_DEV_DATA_DIR", root.join("data"));
    struct RestoreEnv(Option<std::ffi::OsString>);
    impl Drop for RestoreEnv {
        fn drop(&mut self) {
            match self.0.take() {
                Some(value) => std::env::set_var("ASTRAL_DEV_DATA_DIR", value),
                None => std::env::remove_var("ASTRAL_DEV_DATA_DIR"),
            }
        }
    }
    let _env = RestoreEnv(previous);
    let mut library = Library::default();
    library.settings.plugin_directories.insert(
        "CN_BILIBILI".into(),
        crate::apx_directories::PluginDirectories {
            root: Some(root.join("missing-game").to_string_lossy().into()),
            data: Some(
                root.join("missing-game/吉星派对_Data")
                    .to_string_lossy()
                    .into(),
            ),
            locallow: Some(root.join("missing-locallow").to_string_lossy().into()),
        },
    );
    save_library(&library).unwrap();
    assert!(plugin_status_inner("CN_BILIBILI").directory_error.is_some());
    let mut patch = entry("patch.dll");
    patch.sha256 = sha256_bytes(b"apx!");
    let manifest = PluginManifest {
        platform: "CN_BILIBILI".into(),
        version: "cache-only-fixture".into(),
        files: vec![patch.clone()],
        restore_files: vec![patch.clone()],
        ..Default::default()
    };
    for kind in ["files", "restore"] {
        let cached = apx_cache_file_path("CN_BILIBILI", &manifest.version, kind, &patch).unwrap();
        fs::create_dir_all(cached.parent().unwrap()).unwrap();
        fs::write(cached, b"apx!").unwrap();
    }
    let app = tauri::Builder::<tauri::Wry>::new()
        .any_thread()
        .manage(crate::tasks::TaskManager::default())
        .manage(AppState {
            scan: Mutex::new(None),
            mutation: Arc::new(Mutex::new(())),
            scan_busy: Arc::new(AtomicBool::new(false)),
            preview_busy: Arc::new(AtomicBool::new(false)),
            preview_cancel: Arc::new(AtomicBool::new(false)),
            plugin_cancel: Arc::new(AtomicBool::new(false)),
            apx_cache_busy: Arc::new(Mutex::new(())),
            update_busy: Arc::new(AtomicBool::new(false)),
            update_cancel: Arc::new(AtomicBool::new(false)),
            import_queue: Arc::new(Mutex::new(None)),
        })
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .unwrap();
    let handle = app.handle();
    let manager = handle.state::<crate::tasks::TaskManager>();
    let (id, cancel, _) = manager.begin(
        "后台缓存",
        "apx-prefetch",
        serde_json::json!({"platform":"CN_BILIBILI"}),
    );
    tauri::async_runtime::block_on(cache_jobs::run_with_loader(
        handle.clone(),
        id.clone(),
        "CN_BILIBILI".into(),
        cancel,
        manager.lane.clone(),
        move |_, _| Ok(manifest),
    ));
    let tasks = crate::tasks::tasks_list(handle.state());
    let snapshot = tasks.iter().find(|task| task.id == id).unwrap();
    assert_eq!(snapshot.status, "completed");
    let result = snapshot.result.as_ref().unwrap();
    assert_eq!(result["cacheComplete"], true);
    assert_eq!(result["cacheFiles"], 2);
    assert_eq!(result["cacheBytes"], 8);
    for field in ["warning", "directoryError", "installedFiles", "files"] {
        assert!(
            result.get(field).is_none(),
            "缓存结果不得携带安装字段 {field}"
        );
    }
    assert!(!root.join("missing-game").exists());
    assert!(!root.join("missing-locallow").exists());
    assert!(!plugin_cache_dir("CN_BILIBILI")
        .join("installed-receipt.json")
        .exists());
}

fn entry(name: &str) -> PluginFileEntry {
    PluginFileEntry {
        relative_path: name.into(),
        target_type: "game_root".into(),
        target_path: name.into(),
        sha256: "fixture".into(),
        size: 4,
        description: String::new(),
    }
}

#[test]
fn install_downloads_no_restore_payload_or_optional_metadata() {
    let manifest = PluginManifest {
        files: vec![entry("patch.dll"), entry("runtime_dependencies.json")],
        restore_files: vec![entry("original.bundle")],
        ..Default::default()
    };
    let install = cache_jobs::entries(&manifest, cache_jobs::Scope::Install);
    assert_eq!(install.len(), 1);
    assert_eq!(
        (install[0].0, install[0].1.relative_path.as_str()),
        ("files", "patch.dll")
    );
    let restore = cache_jobs::entries(&manifest, cache_jobs::Scope::Restore);
    assert_eq!(restore.len(), 1);
    assert_eq!(
        (restore[0].0, restore[0].1.relative_path.as_str()),
        ("restore", "original.bundle")
    );
    let full = cache_jobs::entries(&manifest, cache_jobs::Scope::Complete);
    assert_eq!(full.len(), 2);
}

#[test]
fn background_cache_completes_selected_channel_first_and_never_duplicates_steam() {
    let platforms = cache_jobs::background_platforms("CN_BILIBILI");
    assert_eq!(platforms[0], "CN_BILIBILI");
    assert_eq!(platforms.len(), 5);
    assert!(!platforms.contains(&"INT_STEAM"));
    let repositories: std::collections::BTreeSet<_> = platforms
        .iter()
        .map(|platform| plugin_repository_platform(platform))
        .collect();
    assert_eq!(repositories.len(), platforms.len());
}

#[test]
fn selected_patch_commits_before_missing_restore_and_other_channel_caches() {
    use tauri::Manager;
    let root = crate::staging::root().join(format!("apx-cache-job-{}", uuid::Uuid::new_v4()));
    let game = root.join("game");
    let local = root.join("locallow");
    fs::create_dir_all(game.join("AstralParty_CN_Data")).unwrap();
    fs::create_dir_all(&local).unwrap();
    let previous = std::env::var_os("ASTRAL_DEV_DATA_DIR");
    std::env::set_var("ASTRAL_DEV_DATA_DIR", root.join("data"));
    struct RestoreEnv(Option<std::ffi::OsString>);
    impl Drop for RestoreEnv {
        fn drop(&mut self) {
            match self.0.take() {
                Some(value) => std::env::set_var("ASTRAL_DEV_DATA_DIR", value),
                None => std::env::remove_var("ASTRAL_DEV_DATA_DIR"),
            }
        }
    }
    let _env = RestoreEnv(previous);
    let mut library = Library::default();
    library.settings.plugin_directories.insert(
        "CN_STEAM".into(),
        crate::apx_directories::PluginDirectories {
            root: Some(game.to_string_lossy().into()),
            data: Some(game.join("AstralParty_CN_Data").to_string_lossy().into()),
            locallow: Some(local.to_string_lossy().into()),
        },
    );
    save_library(&library).unwrap();
    let mut patch = entry("patch.dll");
    patch.sha256 = sha256_bytes(b"apx!");
    let manifest = PluginManifest {
        platform: "CN_STEAM".into(),
        version: "cache-priority-fixture".into(),
        files: vec![patch.clone()],
        restore_files: vec![entry("never-downloaded-original.bundle")],
        ..Default::default()
    };
    let cached = apx_cache_file_path("CN_STEAM", &manifest.version, "files", &patch).unwrap();
    fs::create_dir_all(cached.parent().unwrap()).unwrap();
    fs::write(cached, b"apx!").unwrap();
    let app = tauri::Builder::<tauri::Wry>::new()
        .any_thread()
        .manage(crate::tasks::TaskManager::default())
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .unwrap();
    let handle = app.handle();
    let manager = handle.state::<crate::tasks::TaskManager>();
    let (id, cancel, _) = manager.begin(
        "安装 APX",
        "apx-install",
        serde_json::json!({"platform":"CN_STEAM"}),
    );
    let permit = tauri::async_runtime::block_on(manager.lane.clone().acquire_owned()).unwrap();
    manager.start(handle, &id);
    let prepared = prepare_plugin_manifest_cache(
        "CN_STEAM",
        manifest,
        handle,
        &cancel,
        cache_jobs::Scope::Install,
    )
    .unwrap();
    plugin_apply_entries(
        "CN_STEAM",
        &prepared.files,
        &prepared.version,
        "files",
        false,
        handle,
        &cancel,
        "安装",
        Some(&prepared),
    )
    .unwrap();
    manager.finish(
        handle,
        &id,
        Ok(serde_json::json!(plugin_status_inner("CN_STEAM"))),
    );
    assert_eq!(fs::read(game.join("patch.dll")).unwrap(), b"apx!");
    let installed = crate::tasks::tasks_list(handle.state());
    assert_eq!(
        installed.iter().find(|task| task.id == id).unwrap().status,
        "completed"
    );
    assert!(!cache_manifest_is_complete("CN_STEAM", &prepared).0);
    assert!(!apx_cache_root().join("CN_TAPTAP").exists());
    // 持有通道后排队真实后台任务，马上取消，证明它们不会反转已发布的安装终态。
    cache_jobs::schedule(handle, "CN_STEAM");
    cache_jobs::schedule(handle, "CN_STEAM");
    let pending = crate::tasks::tasks_list(handle.state());
    let backgrounds: Vec<_> = pending
        .iter()
        .filter(|task| task.kind == "apx-prefetch")
        .map(|task| task.id.clone())
        .collect();
    assert_eq!(backgrounds.len(), 5);
    crate::tasks::task_pause(backgrounds[0].clone(), handle.clone()).unwrap();
    for background in backgrounds.iter().skip(1) {
        crate::tasks::task_cancel(background.clone(), handle.clone()).unwrap();
    }
    drop(permit);
    for _ in 0..100 {
        if crate::tasks::tasks_list(handle.state())
            .iter()
            .filter(|task| task.kind == "apx-prefetch")
            .all(|task| matches!(task.status.as_str(), "cancelled" | "paused"))
        {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    let finished = crate::tasks::tasks_list(handle.state());
    assert_eq!(
        finished.iter().find(|task| task.id == id).unwrap().status,
        "completed"
    );
    assert_eq!(
        finished
            .iter()
            .find(|task| task.id == backgrounds[0])
            .unwrap()
            .status,
        "paused"
    );
    assert!(finished
        .iter()
        .filter(|task| task.kind == "apx-prefetch")
        .all(|task| matches!(task.status.as_str(), "cancelled" | "paused")));
    let permit = tauri::async_runtime::block_on(manager.lane.clone().acquire_owned()).unwrap();
    let retry = crate::tasks::task_retry(backgrounds[0].clone(), handle.clone()).unwrap();
    assert_ne!(retry, backgrounds[0]);
    assert_eq!(
        crate::tasks::tasks_list(handle.state())
            .iter()
            .find(|task| task.id == retry)
            .unwrap()
            .kind,
        "apx-prefetch"
    );
    crate::tasks::task_cancel(retry, handle.clone()).unwrap();
    drop(permit);
    for _ in 0..100 {
        if !manager.active() {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(10));
    }
    assert!(!manager.active());
    let permit = tauri::async_runtime::block_on(manager.lane.clone().acquire_owned()).unwrap();
    let (foreground, _, _) = manager.begin(
        "后续用户操作",
        "apx-install",
        serde_json::json!({"platform":"CN_BILIBILI"}),
    );
    let (failure, flag, _) = manager.begin(
        "其他渠道离线缓存",
        "apx-prefetch",
        serde_json::json!({"platform":"CN_TAPTAP"}),
    );
    let loaded = std::sync::Arc::new(AtomicBool::new(false));
    let signal = loaded.clone();
    let worker = tauri::async_runtime::spawn(cache_jobs::run_with_loader(
        handle.clone(),
        failure.clone(),
        "CN_TAPTAP".into(),
        flag,
        manager.lane.clone(),
        move |_, _| {
            signal.store(true, Ordering::Release);
            Err("隔离夹具：其他渠道网络不可达".into())
        },
    ));
    drop(permit);
    let foreground_permit =
        tauri::async_runtime::block_on(manager.lane.clone().acquire_owned()).unwrap();
    assert!(
        !loaded.load(Ordering::Acquire),
        "已排队用户操作必须先于自动缓存访问网络"
    );
    manager.start(handle, &foreground);
    manager.finish(handle, &foreground, Ok(serde_json::json!({})));
    drop(foreground_permit);
    tauri::async_runtime::block_on(worker).unwrap();
    assert!(loaded.load(Ordering::Acquire));
    let finished = crate::tasks::tasks_list(handle.state());
    assert_eq!(
        finished
            .iter()
            .find(|task| task.id == failure)
            .unwrap()
            .status,
        "failed"
    );
    assert_eq!(
        finished.iter().find(|task| task.id == id).unwrap().status,
        "completed"
    );
    assert_eq!(fs::read(game.join("patch.dll")).unwrap(), b"apx!");
}
