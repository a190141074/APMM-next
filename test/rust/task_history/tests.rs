use super::*;
#[test]
fn passwords_and_ephemeral_queues_are_never_persisted() {
    assert!(retry_args("package-export", &serde_json::json!({"password":"secret"})).is_none());
    assert!(retry_args("package-commit", &serde_json::json!({"queueId":"gone"})).is_none());
    assert!(retry_args(
        "candidate-similarity-clean",
        &serde_json::json!({"scanId":"old","candidateIds":["chosen"]})
    )
    .is_none());
    assert!(retry_args("aux-run", &serde_json::json!({"command":"sync"})).is_some());
}
#[test]
fn restart_marks_running_work_interrupted_with_a_new_revision() {
    let root = crate::staging::create("task-history-test").unwrap();
    let path = root.join("history.json");
    std::fs::write(&path, serde_json::json!([{
        "snapshot":{"id":"task", "title":"提取", "kind":"aux-run", "status":"running", "phase":"extract", "message":"", "done":2, "total":10, "speed":null,"revision":7,"canCancel":true,"result":null},
        "args":{"command":"sync","category":"cursor"}
    }]).to_string()).unwrap();
    let rows = load(&path).unwrap();
    assert_eq!(rows[0].snapshot.status, "failed");
    assert_eq!(rows[0].snapshot.revision, 8);
    assert!(rows[0].snapshot.can_retry);
    assert!(!rows[0].snapshot.can_cancel);
    crate::staging::remove(root).unwrap();
}

#[test]
fn restart_disables_legacy_cleanup_retry_and_requests_a_fresh_scan() {
    let root = crate::staging::create("similarity-history").unwrap();
    let path = root.join("history.json");
    std::fs::write(&path, serde_json::json!([{
        "snapshot":{"id":"old-clean","title":"候选回收","kind":"candidate-similarity-clean","status":"running","phase":"remove","message":"","done":1,"total":2,"speed":null,"revision":2,"canCancel":true,"result":null},
        "args":{"scanId":"gone","candidateIds":["old-selection"]}
    }]).to_string()).unwrap();
    let records = load(&path).unwrap();
    assert!(records[0].args.is_none());
    assert!(!records[0].snapshot.can_retry);
    assert!(records[0].snapshot.message.contains("重新手动扫描"));
    crate::staging::remove(root).unwrap();
}
