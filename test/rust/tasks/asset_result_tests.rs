// 资产部分失败必须保留可定位结果，普通任务的完成语义保持原样。修改日期：2026-11-26。
use super::*;

fn plugin_exit(code: u32) -> std::process::ExitStatus {
    #[cfg(windows)]
    {
        use std::os::windows::process::ExitStatusExt;
        std::process::ExitStatus::from_raw(code)
    }
    #[cfg(unix)]
    {
        use std::os::unix::process::ExitStatusExt;
        std::process::ExitStatus::from_raw((code as i32) << 8)
    }
}

#[test]
fn scoped_plugin_partial_result_survives_process_exit_and_retries_only_failed_ids() {
    let args = json!({"command":"extract-scope","queries":[{"category":"heroes"}]});
    let report = json!({
        "status":"partial","catalogFingerprint":"current","selectedIds":["hero-a","hero-b"],
        "errors":[{"id":"hero-b","message":"decode failed"},{"id":"unrelated"}]
    });
    let received = crate::auxiliary::run_report("extract-scope", plugin_exit(2), report.clone())
        .expect("范围逐项失败必须保留结构化结果，而不是转为普通错误字符串");
    let mut task = snapshot("aux-run");
    complete_success(&mut task, received);
    assert_eq!(task.status, "failed");
    assert_eq!(task.phase, "partial");
    assert_eq!(task.result.as_ref(), Some(&report));
    let retry = asset_retry_args("aux-run", args, task.result.as_ref());
    assert_eq!(retry["command"], "extract-selection");
    assert_eq!(retry["ids"], json!(["hero-b"]));
    assert_eq!(retry["catalogFingerprint"], "current");
}

#[test]
fn scoped_plugin_fatal_exit_cannot_be_reported_as_a_recoverable_partial() {
    let report = json!({"status":"partial","errors":[{"id":"hero-b"}]});
    assert!(crate::auxiliary::run_report("extract-scope", plugin_exit(1), report).is_err());
}

#[test]
fn scoped_partial_retry_uses_only_failed_ids_from_the_original_matched_scope() {
    let args = json!({"command":"extract-scope","queries":[{"category":"heroes"}]});
    let report = json!({"status":"partial","catalogFingerprint":"current","selectedIds":["hero-a","hero-b"],"errors":[{"id":"hero-b"},{"id":"unrelated"}]});
    let retry = asset_retry_args("aux-run", args, Some(&report));
    assert_eq!(retry["command"], "extract-selection");
    assert_eq!(retry["ids"], json!(["hero-b"]));
    assert_eq!(retry["catalogFingerprint"], "current");
}
use serde_json::json;

fn snapshot(kind: &str) -> TaskSnapshot {
    serde_json::from_value(json!({
        "id":"asset-test", "title":"提取", "kind":kind, "status":"running",
        "phase":"extract", "message":"", "done":2., "total":3., "speed":null,
        "revision":1, "canCancel":true, "canRetry":false, "result":null
    }))
    .unwrap()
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
    assert_eq!(
        asset_retry_args("images-import", args.clone(), Some(&report)),
        args
    );
}

#[test]
fn asset_retry_reads_python_error_items_without_expanding_original_selection() {
    let args = json!({
        "command":"extract-selection","ids":["ready","failed","failed"],
        "catalogFingerprint":"current"
    });
    // Python 的真实 partial 结果通过 errors 公开逐项失败，不保证包含 failedIds。
    let report = json!({
        "status":"partial","processed":2,"extracted":1,"failed":1,
        "errors":[
            {"id":"failed","name":"texture","message":"decode failed"},
            {"id":"outside-selection","message":"untrusted extra id"},
            {"id":"failed","message":"duplicate"}
        ]
    });
    let retry = asset_retry_args("aux-run", args, Some(&report));
    assert_eq!(retry["ids"], json!(["failed"]));
    assert_eq!(retry["catalogFingerprint"], "current");
}

#[test]
fn asset_retry_prefers_structured_failures_and_intersects_export_selection() {
    let args = json!({"ids":["a","b"],"catalogFingerprint":"current","includeAtlases":true});
    let report = json!({
        "failedIds":["outside-selection","b","b"],
        "errors":[{"id":"a"}]
    });
    let retry = asset_retry_args("aux-export", args.clone(), Some(&report));
    assert_eq!(retry["ids"], json!(["b"]));
    assert_eq!(retry["includeAtlases"], true);
    assert_eq!(retry["catalogFingerprint"], "current");
    assert_eq!(
        asset_retry_args(
            "aux-export",
            args.clone(),
            Some(&json!({"failedIds":["atlas-only"]}))
        ),
        args
    );
}

#[test]
fn last_export_copy_accepted_cancel_cannot_become_success() {
    use crate::asset_workbench::{AssetIndex, AssetRecord};
    use std::fs;
    let root = crate::staging::create("asset-export-cancel").unwrap();
    let source_root = root.join("source");
    fs::create_dir_all(source_root.join("outimg")).unwrap();
    let source = source_root.join("outimg/source.png");
    image::RgbaImage::from_pixel(2, 2, image::Rgba([21, 32, 43, 128]))
        .save(&source)
        .unwrap();
    let index = AssetIndex {
        catalog_revision: None,
        schema_version: 1,
        catalog_fingerprint: "unchanged-catalog".into(),
        source_version: "fixture".into(),
        scanned_at: 1,
        resources: vec![AssetRecord {
            id: "last-image".into(),
            name: "last-image".into(),
            kind: "texture".into(),
            category: "ui".into(),
            package_name: Some("fixture".into()),
            status: "ready".into(),
            image_path: Some("outimg/source.png".into()),
            sha256: Some(crate::sha256_file(&source).unwrap()),
            ..Default::default()
        }],
        warnings: vec![],
        coverage: None,
    };
    let rows = index.resources.iter().collect::<Vec<_>>();
    for cancel_after_copy in [true, false] {
        let directory = root.join(if cancel_after_copy {
            "cancelled"
        } else {
            "completed"
        });
        fs::create_dir(&directory).unwrap();
        let manager = TaskManager::default();
        let flag = Arc::new(AtomicBool::new(false));
        manager.entries.lock().unwrap().insert(
            "asset-test".into(),
            Entry {
                snapshot: snapshot("aux-export"),
                cancel: flag.clone(),
                args: None,
                pause: false,
            },
        );
        let result = crate::asset_workbench::export::copy_rows(
            &source_root,
            &directory,
            &index,
            &rows,
            &flag,
            None,
            |done, total| {
                assert_eq!((done, total), (1, 1));
                if cancel_after_copy {
                    cancel_entry(
                        manager
                            .entries
                            .lock()
                            .unwrap()
                            .get_mut("asset-test")
                            .unwrap(),
                    )
                    .unwrap();
                }
            },
            || manager.enter_commit().map(|_| ()),
        );
        if cancel_after_copy {
            let error = result.unwrap_err();
            assert!(error.contains("已导出 1 张图片"));
            assert!(error.contains(&directory.display().to_string()));
        } else {
            assert_eq!(result.unwrap()["status"], "ok");
            assert!(cancel_entry(
                manager
                    .entries
                    .lock()
                    .unwrap()
                    .get_mut("asset-test")
                    .unwrap()
            )
            .is_err());
        }
        let manifest: Value =
            serde_json::from_slice(&fs::read(directory.join("asset-manifest.json")).unwrap())
                .unwrap();
        assert_eq!(
            manifest["status"],
            if cancel_after_copy { "cancelled" } else { "ok" }
        );
        assert_eq!(manifest["exported"], 1);
        assert!(crate::originals::valid_local(
            &directory.join(manifest["files"][0]["file"].as_str().unwrap()),
            index.resources[0].sha256.as_deref().unwrap(),
        ));
    }
    crate::staging::remove(root).unwrap();
}

#[test]
fn explicit_asset_run_report_respects_accepted_cancel_and_keeps_committed_outputs() {
    let root = crate::staging::create("asset-completion-gate").unwrap();
    let committed = root.join("committed-index.json");
    std::fs::write(&committed, b"already-committed-plugin-output").unwrap();
    for cancel_first in [true, false] {
        let manager = TaskManager::default();
        manager.entries.lock().unwrap().insert(
            "asset-test".into(),
            Entry {
                snapshot: snapshot("aux-run"),
                cancel: Arc::new(AtomicBool::new(false)),
                args: None,
                pause: false,
            },
        );
        if cancel_first {
            cancel_entry(
                manager
                    .entries
                    .lock()
                    .unwrap()
                    .get_mut("asset-test")
                    .unwrap(),
            )
            .unwrap();
        }
        let report = json!({"status":"ok","processed":1,"catalogFingerprint":"current"});
        let result = complete_asset_run(report.clone(), || manager.enter_commit().map(|_| ()));
        if cancel_first {
            let error = result.unwrap_err();
            assert!(error.contains("已取消"));
            assert!(error.contains("已提交"));
            assert!(error.contains("保留"));
            assert!(!error.contains("回滚"));
        } else {
            assert_eq!(result.unwrap(), report);
            assert!(cancel_entry(
                manager
                    .entries
                    .lock()
                    .unwrap()
                    .get_mut("asset-test")
                    .unwrap()
            )
            .is_err());
        }
        assert_eq!(
            std::fs::read(&committed).unwrap(),
            b"already-committed-plugin-output"
        );
    }
    crate::staging::remove(root).unwrap();
}
