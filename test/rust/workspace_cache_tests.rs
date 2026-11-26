//! 派生缓存的库基线、环境指纹与迟到构建边界。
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
fn item(canonical: &str) -> ResourceAction {
    ResourceAction {
        entity_id: "0".into(),
        section: "cursors".into(),
        canonical: canonical.into(),
        hash: Some("new".into()),
    }
}
#[test]
fn apply_cache_preserves_original_environment_and_increases_revision_once() {
    let mut cache = fixture();
    let change = advance(&mut cache, "before", "after", &[item("cursor_up")]).unwrap();
    assert_eq!((change.base_revision, change.revision), (7, 8));
    assert_eq!(cache.key, "after:original-environment");
    assert_eq!(
        cache.snapshot.resources[0].original_url.as_deref(),
        Some("original.png")
    );
    let unchanged = advance(&mut cache, "after", "after", &[item("cursor_up")]).unwrap();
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
        assert!(advance(&mut cache, before, "after", &[item(slot)]).is_none());
        assert_eq!(serde_json::to_value(&cache).unwrap(), original);
    }
    let mut cache = fixture();
    cache.snapshot.version = "previous-version".into();
    assert!(advance(&mut cache, "before", "after", &[item("cursor_up")]).is_none());
    assert_eq!(cache.key, "before:original-environment");
}
