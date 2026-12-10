//! 覆盖已提交展示增量的整批边界、重复目标和资源身份，不触碰本机游戏或资源库。
//! Modified by OpenAI - 2026-12-10。旧夹具没有公共目录视图仍可使用。
use super::*;
use crate::dto::{ResourceRecord, WorkspaceSettings};

pub(crate) fn row(canonical: &str) -> ResourceRecord {
    serde_json::from_value(serde_json::json!({
        "key": format!("cursors/{canonical}"), "category": "cursors",
        "entityId": "0", "entityName": "光标", "section": "cursors",
        "sectionLabel": "光标", "canonical": canonical, "groupKey": "cursors/0",
        "fullName": canonical, "applicationSlot": canonical,
        "originalUrl": "original.png", "files": [], "activeHash": "old", "disabled": false
    }))
    .unwrap()
}
pub(crate) fn snapshot() -> WorkspaceSnapshot {
    WorkspaceSnapshot {
        revision: 12,
        catalog: None,
        version: env!("CARGO_PKG_VERSION").into(),
        data_dir: "fixture".into(),
        game_dir: None,
        resources: vec![row("cursor_up"), row("cursor_down"), row("cursor_other")],
        settings: WorkspaceSettings::from(&crate::storage::Settings::default()),
        migrated: false,
    }
}
fn action(canonical: &str, hash: Option<&str>) -> ResourceAction {
    ResourceAction {
        entity_id: "0".into(),
        section: "cursors".into(),
        canonical: canonical.into(),
        hash: hash.map(str::to_string),
    }
}
#[test]
fn apply_delta_single_and_group_keep_unrelated_metadata() {
    let mut value = snapshot();
    let untouched = serde_json::to_value(&value.resources[2]).unwrap();
    let change = apply(&mut value, &[action("cursor_up", Some("new"))]).unwrap();
    assert_eq!(
        (
            change.base_revision,
            change.revision,
            change.resources.len()
        ),
        (12, 13, 1)
    );
    assert_eq!(change.resources[0].active_hash.as_deref(), Some("new"));
    assert_eq!(
        change.resources[0].original_url.as_deref(),
        Some("original.png")
    );
    let change = apply(
        &mut value,
        &[action("cursor_up", None), action("cursor_down", None)],
    )
    .unwrap();
    assert_eq!(
        (
            change.base_revision,
            change.revision,
            change.resources.len()
        ),
        (13, 14, 2)
    );
    assert!(change
        .resources
        .iter()
        .all(|r| r.active_hash.is_none() && !r.disabled));
    assert_eq!(
        serde_json::to_value(&value.resources[2]).unwrap(),
        untouched
    );
}
#[test]
fn apply_delta_missing_or_wrong_identity_leaves_entire_snapshot_unchanged() {
    let mut value = snapshot();
    let before = serde_json::to_value(&value).unwrap();
    assert!(apply(
        &mut value,
        &[action("cursor_up", None), action("missing", None)]
    )
    .is_none());
    let mut wrong = action("cursor_down", None);
    wrong.entity_id = "another-entity".into();
    assert!(apply(&mut value, &[action("cursor_up", None), wrong]).is_none());
    assert_eq!(serde_json::to_value(&value).unwrap(), before);
}
#[test]
fn apply_delta_duplicate_targets_use_committed_last_value_and_noop_does_not_advance() {
    let mut value = snapshot();
    let change = apply(
        &mut value,
        &[action("cursor_up", Some("new")), action("cursor_up", None)],
    )
    .unwrap();
    assert_eq!(change.resources.len(), 1);
    assert!(change.resources[0].active_hash.is_none());
    let change = apply(&mut value, &[action("cursor_up", None)]).unwrap();
    assert_eq!((change.base_revision, change.revision), (13, 13));
    assert!(change.resources.is_empty());
    value.resources[0].disabled = true;
    let change = apply(&mut value, &[action("cursor_up", None)]).unwrap();
    assert_eq!(change.revision, 14);
    assert!(!value.resources[0].disabled);
}
