//! 派生缓存的库基线、环境指纹与迟到构建边界。
//! Modified by OpenAI - 2026-12-10。资料切换要求完整刷新且不能接续旧增量。
use super::*;
fn fixture() -> Saved {
    let settings = serde_json::to_value(crate::dto::WorkspaceSettings::from(
        &crate::storage::Settings::default(),
    ))
    .unwrap();
    Saved { schema: 1, key: "before:original-environment".into(), snapshot:
        serde_json::from_value(serde_json::json!({
            "revision": 7, "version": env!("CARGO_PKG_VERSION"), "dataDir": "fixture",
            "gameDir": null, "settings": settings, "migrated": false,
            "resources": [{"key": "cursors/cursor_up", "category": "cursors", "entityId": "0",
                "entityName": "光标", "section": "cursors", "sectionLabel": "光标", "canonical": "cursor_up",
                "groupKey": "cursors/0", "fullName": "cursor_up", "applicationSlot": "cursor_up",
                "originalUrl": "original.png", "activeHash": "old", "disabled": false, "files": []}]
        })).unwrap() }
}

#[test]
fn catalog_revision_switch_requires_full_refresh_without_changing_candidates() {
    let mut before = fixture().snapshot;
    before.catalog = Some(crate::resource_index::catalog::seed().view());
    let mut next = before.clone();
    next.catalog.as_mut().unwrap().revision = "new-catalog".into();
    let change = delta(&before, &next);
    assert!(change.full_refresh);
    assert!(change.resources.is_empty());
    assert!(change.removed_keys.is_empty());
    assert_eq!(
        serde_json::to_value(&before.resources).unwrap(),
        serde_json::to_value(&next.resources).unwrap()
    );
}

#[test]
fn old_catalog_cache_cannot_promote_an_incremental_commit() {
    let mut saved = fixture();
    let mut catalog = crate::resource_index::catalog::seed().view();
    catalog.revision = "unavailable-old-catalog".into();
    saved.snapshot.catalog = Some(catalog);
    let before = serde_json::to_value(&saved).unwrap();
    assert!(apply(&mut saved, "before", "after", "cursor_up").is_none());
    assert_eq!(serde_json::to_value(&saved).unwrap(), before);
}
fn item(canonical: &str) -> ResourceAction {
    ResourceAction {
        entity_id: "0".into(),
        section: "cursors".into(),
        canonical: canonical.into(),
        hash: Some("new".into()),
    }
}
fn apply(cache: &mut Saved, before: &str, after: &str, canonical: &str) -> Option<WorkspaceDelta> {
    advance(cache, before, after, |snapshot| {
        crate::workspace_apply_delta::apply(snapshot, &[item(canonical)])
    })
}
#[test]
fn apply_cache_preserves_original_environment_and_increases_revision_once() {
    let mut cache = fixture();
    let change = apply(&mut cache, "before", "after", "cursor_up").unwrap();
    assert_eq!((change.base_revision, change.revision), (7, 8));
    assert_eq!(cache.key, "after:original-environment");
    assert_eq!(
        cache.snapshot.resources[0].original_url.as_deref(),
        Some("original.png")
    );
    let unchanged = apply(&mut cache, "after", "after", "cursor_up").unwrap();
    assert_eq!((unchanged.base_revision, unchanged.revision), (8, 8));
}
#[test]
fn apply_cache_stale_library_old_format_or_unknown_slot_never_promotes_cache() {
    for (key, before, slot) in [
        ("before:environment", "another-library", "cursor_up"),
        ("legacy-combined-fingerprint", "before", "cursor_up"),
        ("before:environment", "before", "unknown"),
    ] {
        let mut cache = fixture();
        cache.key = key.into();
        let original = serde_json::to_value(&cache).unwrap();
        assert!(apply(&mut cache, before, "after", slot).is_none());
        assert_eq!(serde_json::to_value(&cache).unwrap(), original);
    }
    let mut cache = fixture();
    cache.snapshot.version = "previous-version".into();
    assert!(apply(&mut cache, "before", "after", "cursor_up").is_none());
    assert_eq!(cache.key, "before:original-environment");
}

#[test]
fn classification_delta_reads_both_committed_slots_and_preserves_untouched_rows() {
    let mut snapshot = fixture().snapshot;
    let mut lib = Library::default();
    let from = ResourceSlot::from_parsed(&crate::parse_filename("UT_Platform_115").unwrap());
    let target = ResourceSlot::from_parsed(&crate::parse_filename("UT_Land_114").unwrap());
    for slot in [&from, &target] {
        snapshot.resources.push(crate::workspace_catalog::record(
            &lib,
            &slot.section_key,
            &slot.canonical,
            &slot.hero_id,
        ));
        get_resource(
            &mut lib,
            &slot.category,
            &slot.hero_id,
            &slot.section_key,
            &slot.canonical,
        );
    }
    let anchor = serde_json::to_value(&snapshot.resources[0]).unwrap();
    snapshot.resources[1].active_hash = Some("moving".into());
    crate::candidate_management::put_candidate(
        &mut lib,
        &target,
        FileEntry {
            hash: "moving".into(),
            rel_path: "lands/114/land/new.png".into(),
            ..Default::default()
        },
    );
    let change =
        classified_rows(&mut snapshot, &lib, &[&from, &target], Path::new("vault")).unwrap();
    assert_eq!(
        (
            change.base_revision,
            change.revision,
            change.resources.len()
        ),
        (7, 8, 2)
    );
    assert!(change.resources[0].active_hash.is_none());
    assert_eq!(change.resources[1].files[0].hash, "moving");
    assert_eq!(
        Path::new(&change.resources[1].files[0].path),
        Path::new("vault/lands/114/land/new.png")
    );
    assert_eq!(
        serde_json::to_value(&snapshot.resources[0]).unwrap(),
        anchor
    );
    let before = serde_json::to_value(&snapshot).unwrap();
    let missing = ResourceSlot::from_parsed(&crate::parse_filename("UT_Land_115").unwrap());
    assert!(classified_rows(&mut snapshot, &lib, &[&from, &missing], Path::new("vault")).is_none());
    assert_eq!(serde_json::to_value(&snapshot).unwrap(), before);
}
