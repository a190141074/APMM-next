use super::*;

fn running() -> TaskManager {
    let manager = TaskManager::default();
    let snapshot = TaskSnapshot {
        id: "test".into(),
        title: "创建预设".into(),
        kind: "preset-create".into(),
        status: "running".into(),
        phase: "scan".into(),
        message: String::new(),
        done: 0.,
        total: None,
        speed: None,
        revision: 2,
        workspace_revision: None,
        can_cancel: true,
        can_retry: false,
        result: None,
    };
    manager.entries.lock().unwrap().insert(
        "test".into(),
        Entry {
            snapshot,
            cancel: Arc::new(AtomicBool::new(false)),
            args: None,
            pause: false,
        },
    );
    manager
}

#[test]
fn accepted_cancel_prevents_entering_commit() {
    let manager = running();
    cancel_entry(manager.entries.lock().unwrap().get_mut("test").unwrap()).unwrap();
    assert!(manager.enter_commit().is_err());
    let entries = manager.entries.lock().unwrap();
    assert_eq!(entries["test"].snapshot.phase, "scan");
    assert_eq!(entries["test"].snapshot.revision, 2);
}

#[test]
fn entering_commit_rejects_later_cancel() {
    let manager = running();
    let committed = manager.enter_commit().unwrap().unwrap();
    assert_eq!(committed.phase, "commit");
    assert!(!committed.can_cancel);
    let mut entries = manager.entries.lock().unwrap();
    assert!(cancel_entry(entries.get_mut("test").unwrap()).is_err());
    assert!(!entries["test"].cancel.load(Ordering::Acquire));
}

#[test]
fn readonly_similarity_scan_never_becomes_the_mutating_task_context() {
    let manager = running();
    let snapshot = manager.entries.lock().unwrap()["test"].snapshot.clone();
    manager.entries.lock().unwrap().insert(
        "scan".into(),
        Entry {
            snapshot: TaskSnapshot {
                id: "scan".into(),
                kind: "candidate-similarity-scan".into(),
                ..snapshot
            },
            cancel: Arc::new(AtomicBool::new(true)),
            args: None,
            pause: false,
        },
    );
    assert_eq!(manager.current().unwrap().0, "test");
    assert_eq!(manager.enter_commit().unwrap().unwrap().id, "test");
    assert!(manager.entries.lock().unwrap()["scan"].snapshot.can_cancel);
}

#[test]
fn cancelled_cleanup_keeps_the_completed_item_report() {
    let manager = running();
    let mut snapshot = manager.entries.lock().unwrap()["test"].snapshot.clone();
    snapshot.kind = "candidate-similarity-clean".into();
    let report = serde_json::json!({"status":"cancelled","removedIds":["done"],"notProcessed":["next"],"errors":[]});
    complete_success(&mut snapshot, report.clone());
    assert_eq!(snapshot.status, "cancelled");
    assert_eq!(snapshot.result, Some(report));
}

#[test]
fn only_readonly_scan_has_no_legacy_commit_or_cancellation_context() {
    let manager = running();
    manager
        .entries
        .lock()
        .unwrap()
        .get_mut("test")
        .unwrap()
        .snapshot
        .kind = "candidate-similarity-scan".into();
    assert!(manager.current().is_none());
    assert!(manager.enter_commit().unwrap().is_none());
    assert!(!manager.foreground_waiting());
    assert!(manager.entries.lock().unwrap()["test"].snapshot.can_cancel);
}

#[test]
fn foreground_waiting_ignores_cancelled_jobs_and_readonly_scans() {
    let manager = running();
    assert!(manager.foreground_waiting());
    manager
        .entries
        .lock()
        .unwrap()
        .get_mut("test")
        .unwrap()
        .cancel
        .store(true, Ordering::Release);
    assert!(!manager.foreground_waiting());
    let mut entries = manager.entries.lock().unwrap();
    let entry = entries.get_mut("test").unwrap();
    entry.cancel.store(false, Ordering::Release);
    entry.snapshot.kind = "apx-prefetch".into();
    drop(entries);
    assert!(!manager.foreground_waiting());
}

#[test]
fn partial_cleanup_keeps_committed_items_and_reports_failure() {
    let manager = running();
    let mut snapshot = manager.entries.lock().unwrap()["test"].snapshot.clone();
    snapshot.kind = "candidate-similarity-clean".into();
    let report = serde_json::json!({"status":"partial","removedIds":["done"],"notProcessed":[],"errors":[{"id":"bad","reason":"文件变化"}]});
    complete_success(&mut snapshot, report.clone());
    assert_eq!(snapshot.status, "failed");
    assert_eq!(snapshot.phase, "partial");
    assert_eq!(snapshot.result, Some(report));
}

#[test]
fn missing_later_delta_revokes_the_previous_workspace_refresh_proof() {
    let manager = running();
    manager.record_workspace_revision("test", 42);
    assert_eq!(
        manager.entries.lock().unwrap()["test"]
            .snapshot
            .workspace_revision,
        Some(42)
    );
    manager.invalidate_workspace_revision("test");
    assert_eq!(
        manager.entries.lock().unwrap()["test"]
            .snapshot
            .workspace_revision,
        None
    );
}

#[test]
fn cancel_and_commit_can_never_both_be_accepted() {
    for _ in 0..32 {
        let manager = Arc::new(running());
        let barrier = Arc::new(std::sync::Barrier::new(2));
        let worker = manager.clone();
        let start = barrier.clone();
        let cancelling = std::thread::spawn(move || {
            start.wait();
            cancel_entry(worker.entries.lock().unwrap().get_mut("test").unwrap()).is_ok()
        });
        barrier.wait();
        let committed = manager.enter_commit().is_ok();
        let cancelled = cancelling.join().unwrap();
        assert_ne!(committed, cancelled);
    }
}
