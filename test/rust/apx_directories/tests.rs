use super::*;
#[test]
fn apx_directories_migrate_only_original_platform_and_roundtrip() {
    let mut settings: Settings = serde_json::from_value(serde_json::json!({"pluginPlatform":"CN_TAPTAP", "pluginRootDir":"B:/tap", "pluginLocallowDir":"B:/tap-cache"})).unwrap();
    migrate_plugin_directories(&mut settings);
    assert_eq!(settings.plugin_directories.len(), 1);
    assert_eq!(
        settings.plugin_directories["CN_TAPTAP"].root.as_deref(),
        Some("B:/tap")
    );
    assert!(configured_directory(&settings, "CN_STEAM", "root").is_none());
    assert!(settings.plugin_root_dir.is_none());
    let mut restored: Settings =
        serde_json::from_str(&serde_json::to_string(&settings).unwrap()).unwrap();
    migrate_plugin_directories(&mut restored);
    assert_eq!(restored.plugin_directories.len(), 1);

    let mut existing: Settings = serde_json::from_value(serde_json::json!({
        "pluginPlatform": "CN_TAPTAP",
        "pluginRootDir": "B:/legacy-tap",
        "pluginLocallowDir": "B:/legacy-cache",
        "pluginDirectories": {
            "CN_TAPTAP": {"root": "B:/current-tap"},
            "CN_STEAM": {"root": "B:/steam"}
        }
    }))
    .unwrap();
    migrate_plugin_directories(&mut existing);
    assert_eq!(existing.plugin_directories.len(), 2);
    assert_eq!(
        existing.plugin_directories["CN_TAPTAP"].root.as_deref(),
        Some("B:/current-tap")
    );
    assert_eq!(
        existing.plugin_directories["CN_TAPTAP"].locallow.as_deref(),
        Some("B:/legacy-cache")
    );
    assert_eq!(
        existing.plugin_directories["CN_STEAM"].root.as_deref(),
        Some("B:/steam")
    );
    assert!(existing.plugin_root_dir.is_none());
}
#[test]
fn apx_directories_changes_preserve_other_fields_and_platforms() {
    let mut settings = Settings::default();
    set_directory(&mut settings, "CN_STEAM", "root", "B:/steam".into()).unwrap();
    set_directory(&mut settings, "CN_TAPTAP", "root", "B:/tap".into()).unwrap();
    set_directory(&mut settings, "CN_STEAM", "locallow", "B:/cache".into()).unwrap();
    assert_eq!(
        settings.plugin_directories["CN_TAPTAP"].root.as_deref(),
        Some("B:/tap")
    );
    assert_eq!(
        settings.plugin_directories["CN_STEAM"].root.as_deref(),
        Some("B:/steam")
    );
    assert!(settings.plugin_directories["CN_STEAM"].data.is_none());
    assert!(set_directory(&mut settings, "BAD", "root", "B:/bad".into()).is_err());
    assert!(set_directory(&mut settings, "CN_ANDROID", "root", "B:/bad".into()).is_err());
    assert!(set_directory(&mut settings, "CN_STEAM", "bad", "B:/bad".into()).is_err());
    assert_eq!(settings.plugin_directories.len(), 2);
}
#[test]
fn apx_directories_detection_keeps_channels_separate_and_does_not_write() {
    let root = crate::staging::work_root().join(format!("apx-path-test-{}", uuid::Uuid::new_v4()));
    let tap = root.join("tap");
    let bili = root.join("bili");
    std::fs::create_dir_all(tap.join("吉星派对_Data")).unwrap();
    std::fs::create_dir_all(bili.join("吉星派对_Data")).unwrap();
    let mut settings = Settings::default();
    set_directory(
        &mut settings,
        "CN_TAPTAP",
        "root",
        tap.to_string_lossy().into(),
    )
    .unwrap();
    set_directory(
        &mut settings,
        "CN_BILIBILI",
        "root",
        bili.to_string_lossy().into(),
    )
    .unwrap();
    let before = serde_json::to_string(&settings).unwrap();
    let paths = directory_candidates(&settings, "CN_TAPTAP", "data", None).unwrap();
    assert_eq!(
        paths,
        vec![tap.join("吉星派对_Data").to_string_lossy().into_owned()]
    );
    assert!(directory_candidates(&settings, "CN_WEGAME", "data", None)
        .unwrap()
        .is_empty());
    assert_eq!(before, serde_json::to_string(&settings).unwrap());
    assert_eq!(platform_game_root(&settings, "CN_BILIBILI"), Some(bili));
}
