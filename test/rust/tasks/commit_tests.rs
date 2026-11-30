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
