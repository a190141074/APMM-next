// 资产部分失败必须保留可定位结果，普通任务的完成语义保持原样。修改日期：2026-11-26。
use super::*;
use serde_json::json;

fn snapshot(kind: &str) -> TaskSnapshot {
    serde_json::from_value(json!({
        "id":"asset-test", "title":"提取", "kind":kind, "status":"running",
        "phase":"extract", "message":"", "done":2., "total":3., "speed":null,
        "revision":1, "canCancel":true, "canRetry":false, "result":null
    })).unwrap()
}

#[test]
fn asset_partial_is_failed_but_retains_success_and_error_details() {
    for kind in ["aux-run", "aux-export"] {
        let mut task = snapshot(kind);
        let report = json!({"status":"partial", "extracted":2, "failedIds":["missing"], "errors":[{"id":"missing"}]});
        complete_success(&mut task, report.clone());
        assert_eq!(task.status, "failed");
        assert_eq!(task.phase, "partial");
        assert_eq!(task.result, Some(report));
    }
}

#[test]
fn non_asset_result_keeps_existing_completion_semantics() {
    let mut task = snapshot("images-import");
    complete_success(&mut task, json!({"status":"partial"}));
    assert_eq!(task.status, "completed");
    let mut asset = snapshot("aux-run");
    complete_success(&mut asset, json!({"status":"ok"}));
    assert_eq!(asset.status, "completed");
}

#[test]
fn asset_retry_keeps_fingerprint_and_targets_failed_ids_only() {
    let args = json!({"command":"extract-selection","ids":["ready","failed"],"catalogFingerprint":"current"});
    let report = json!({"status":"partial","failedIds":["failed"]});
    let retry = asset_retry_args("aux-run", args.clone(), Some(&report));
    assert_eq!(retry["ids"], json!(["failed"]));
    assert_eq!(retry["catalogFingerprint"], "current");
    assert_eq!(asset_retry_args("images-import", args.clone(), Some(&report)), args);
}
