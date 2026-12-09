// 后台缓存只能占用空闲通道，取消任务不能阻止前台工作。
// 修改日期：2026-12-08。验证用户排队任务优先级与已取消任务的让位规则。
use super::*;

fn entry(id: &str, background: bool) -> Entry {
    Entry {
        snapshot: serde_json::from_value(serde_json::json!({
            "id":id, "kind":if background { "apx-prefetch" } else { "apx-cache" }, "title":"缓存", "status":"queued",
            "phase":"prepare", "message":"", "done":0., "total":null,
            "speed":null, "revision":1, "workspaceRevision":null,
            "canCancel":true, "canRetry":false, "result":null
        })).unwrap(),
        cancel: Arc::new(AtomicBool::new(false)),
        args: Some(serde_json::json!({"platform":id,"background":background})),
        pause: false,
    }
}

#[test]
fn queued_user_install_takes_priority_over_automatic_cache() {
    let manager = TaskManager::default();
    let mut background = entry("CN_STEAM", true);
    background.snapshot.status = "queued".into();
    let mut foreground = entry("CN_TAPTAP", false);
    foreground.snapshot.kind = "apx-install".into();
    foreground.snapshot.status = "queued".into();
    manager
        .entries
        .lock()
        .unwrap()
        .insert("background".into(), background);
    manager
        .entries
        .lock()
        .unwrap()
        .insert("foreground".into(), foreground);
    assert!(manager.background_must_wait("background"));
    assert!(!manager.background_must_wait("foreground"));
    manager
        .entries
        .lock()
        .unwrap()
        .get_mut("foreground")
        .unwrap()
        .cancel
        .store(true, Ordering::Release);
    assert!(!manager.background_must_wait("background"));
}
