use super::*;
#[test]
fn passwords_and_ephemeral_queues_are_never_persisted() {
    assert!(retry_args("package-export", &serde_json::json!({"password":"secret"})).is_none());
    assert!(retry_args("package-commit", &serde_json::json!({"queueId":"gone"})).is_none());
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
