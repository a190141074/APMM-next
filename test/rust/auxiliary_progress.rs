// 旧插件没有阶段字段时保持兼容，新插件的收尾进度不能退回解压。修改于 2026-11-28。
use super::progress_phase;
use serde_json::json;

#[test]
fn preserves_phase_through_asset_progress_adapter() {
    for phase in [
        "prepare",
        "extract",
        "prepare-output",
        "validate",
        "commit",
        "cleanup",
    ] {
        assert_eq!(
            progress_phase("extract-scope", &json!({"phase": phase})),
            phase
        );
    }
}

#[test]
fn legacy_and_unknown_phases_keep_command_fallback() {
    for event in [
        json!({}),
        json!({"phase": ""}),
        json!({"phase": 3}),
        json!({"phase": "unrecognized"}),
    ] {
        assert_eq!(progress_phase("scan", &event), "scan");
        assert_eq!(progress_phase("extract-selection", &event), "extract");
    }
}
