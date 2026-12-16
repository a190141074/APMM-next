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
fn steam_test_channel_shares_regular_directory_and_policy_configuration() {
    let mut settings = Settings::default();
    set_directory_with_policy(
        &mut settings,
        "CN_STEAM_TEST",
        "root",
        "B:/steam-cn".into(),
        Some(DIRECTORY_POLICY_KEEP),
    )
    .unwrap();

    assert_eq!(settings.plugin_directories.len(), 1);
    assert_eq!(
        configured_directory(&settings, "CN_STEAM", "root"),
        configured_directory(&settings, "CN_STEAM_TEST", "root")
    );
    assert_eq!(
        directory_policy(&settings, "CN_STEAM", "root"),
        Some(DIRECTORY_POLICY_KEEP)
    );
    set_directory(
        &mut settings,
        "CN_STEAM",
        "data",
        "B:/steam-cn/AstralParty_CN_Data".into(),
    )
    .unwrap();
    assert_eq!(
        configured_directory(&settings, "CN_STEAM_TEST", "data"),
        Some(PathBuf::from("B:/steam-cn/AstralParty_CN_Data"))
    );
}

#[test]
fn apx_directory_policy_controls_version_repair() {
    assert!(should_auto_repair(None));
    assert!(should_auto_repair(Some(DIRECTORY_POLICY_ONCE)));
    assert!(!should_auto_repair(Some(DIRECTORY_POLICY_KEEP)));

    let mut settings = Settings::default();
    set_directory_with_policy(
        &mut settings,
        "CN_STEAM",
        "root",
        "B:/manual".into(),
        Some(DIRECTORY_POLICY_KEEP),
    )
    .unwrap();
    assert_eq!(
        directory_policy(&settings, "CN_STEAM", "root"),
        Some(DIRECTORY_POLICY_KEEP)
    );
    assert!(auto_repair_directories(&mut settings, "test-version"));
    assert!(!auto_repair_directories(&mut settings, "test-version"));
}

#[test]
fn apx_directory_repair_preserves_current_install_when_two_installations_match() {
    let base =
        crate::staging::work_root().join(format!("apx-directory-repair-{}", uuid::Uuid::new_v4()));
    let old_root = base.join("old");
    let new_root = base.join("new");
    std::fs::create_dir_all(old_root.join("AstralParty_CN_Data")).unwrap();
    std::fs::create_dir_all(new_root.join("AstralParty_CN_Data")).unwrap();

    let mut settings = Settings::default();
    set_directory(
        &mut settings,
        "CN_TAPTAP",
        "root",
        old_root.to_string_lossy().into(),
    )
    .unwrap();
    set_directory(
        &mut settings,
        "CN_TAPTAP",
        "data",
        old_root.join("吉星派对_Data").to_string_lossy().into(),
    )
    .unwrap();
    settings.plugin_directory_policies.insert(
        directory_policy_key("CN_TAPTAP", "root"),
        DIRECTORY_POLICY_ONCE.into(),
    );
    settings.plugin_directory_version = Some("old-version".into());

    let expected_root = new_root.clone();
    let expected_data = new_root.join("吉星派对_Data");
    assert!(auto_repair_directories_with(
        &mut settings,
        "new-version",
        |_, platform, which| {
            Ok(match (platform, which) {
                ("CN_TAPTAP", "root") => vec![
                    old_root.to_string_lossy().into(),
                    expected_root.to_string_lossy().into(),
                ],
                ("CN_TAPTAP", "data") => vec![
                    old_root.join("吉星派对_Data").to_string_lossy().into(),
                    expected_data.to_string_lossy().into(),
                ],
                _ => Vec::new(),
            })
        }
    ));
    assert_eq!(
        configured_directory(&settings, "CN_TAPTAP", "root"),
        Some(old_root.clone())
    );
    assert_eq!(
        configured_directory(&settings, "CN_TAPTAP", "data"),
        Some(old_root.join("吉星派对_Data"))
    );
    assert_eq!(directory_policy(&settings, "CN_TAPTAP", "root"), None);
}

#[test]
fn apx_match_rejects_saved_wrong_channel_and_collapses_directory_aliases() {
    let base = crate::staging::work_root().join(format!("apx-match-{}", uuid::Uuid::new_v4()));
    let steam = base.join("steam");
    std::fs::create_dir_all(steam.join("AstralParty_CN_Data")).unwrap();
    let mut settings = Settings::default();
    set_directory(
        &mut settings,
        "CN_TAPTAP",
        "root",
        steam.to_string_lossy().into(),
    )
    .unwrap();
    assert!(directory_candidates(&settings, "CN_TAPTAP", "root", None)
        .unwrap()
        .is_empty());

    let tap = base.join("tap");
    std::fs::create_dir_all(tap.join("吉星派对_Data")).unwrap();
    set_directory(
        &mut settings,
        "CN_TAPTAP",
        "root",
        tap.join(".").to_string_lossy().into(),
    )
    .unwrap();
    set_directory(
        &mut settings,
        "CN_TAPTAP",
        "data",
        tap.join("吉星派对_Data").to_string_lossy().into(),
    )
    .unwrap();
    let candidates = directory_candidates(&settings, "CN_TAPTAP", "root", None).unwrap();
    assert_eq!(candidates.len(), 1);
}

#[test]
fn apx_locallow_uses_confirmed_game_app_identity_instead_of_parallel_default() {
    let base = crate::staging::work_root().join(format!("apx-appinfo-{}", uuid::Uuid::new_v4()));
    let game = base.join("game");
    let data = game.join("吉星派对_Data");
    let locallow = base.join("LocalLow");
    std::fs::create_dir_all(&data).unwrap();
    std::fs::write(data.join("app.info"), "feimo\n渠道缓存\n").unwrap();
    let actual = locallow.join("feimo").join("渠道缓存");
    std::fs::create_dir_all(&actual).unwrap();
    std::fs::create_dir_all(locallow.join("feimo").join("吉星派对")).unwrap();
    let mut settings = Settings::default();
    set_directory(
        &mut settings,
        "CN_TAPTAP",
        "root",
        game.to_string_lossy().into(),
    )
    .unwrap();
    assert_eq!(
        repair_directory_candidates(&settings, "CN_TAPTAP", "locallow", Some(locallow.clone()))
            .unwrap(),
        vec![actual.to_string_lossy().into_owned()]
    );
    assert_eq!(
        platform_locallow_directory(&settings, "CN_TAPTAP", Some(locallow.clone())),
        Some(actual)
    );
    let manual = base.join("manual-cache");
    set_directory(
        &mut settings,
        "CN_TAPTAP",
        "locallow",
        manual.to_string_lossy().into(),
    )
    .unwrap();
    assert_eq!(
        platform_locallow_directory(&settings, "CN_TAPTAP", None),
        Some(manual)
    );
}

#[test]
fn apx_match_locallow_rejects_escaping_metadata_and_preserves_channel_defaults() {
    let base =
        crate::staging::work_root().join(format!("apx-appinfo-invalid-{}", uuid::Uuid::new_v4()));
    let game = base.join("game");
    let data = game.join("吉星派对_Data");
    let locallow = base.join("LocalLow");
    let expected = locallow.join("feimo").join("吉星派对");
    std::fs::create_dir_all(&data).unwrap();
    std::fs::create_dir_all(&expected).unwrap();
    std::fs::write(data.join("app.info"), "../outside\ncache\n").unwrap();
    let mut settings = Settings::default();
    set_directory(
        &mut settings,
        "CN_BILIBILI",
        "root",
        game.to_string_lossy().into(),
    )
    .unwrap();
    let before = serde_json::to_string(&settings).unwrap();
    assert_eq!(
        repair_directory_candidates(&settings, "CN_BILIBILI", "locallow", Some(locallow)).unwrap(),
        vec![expected.to_string_lossy().into_owned()]
    );
    assert_eq!(serde_json::to_string(&settings).unwrap(), before);
    assert!(!base.join("outside").exists());
}

#[test]
fn apx_version_repair_uses_unique_result_and_expires_once_policy_even_when_unchanged() {
    let mut settings = Settings::default();
    set_directory_with_policy(
        &mut settings,
        "CN_TAPTAP",
        "root",
        "B:/old".into(),
        Some(DIRECTORY_POLICY_ONCE),
    )
    .unwrap();
    assert!(auto_repair_directories_with(
        &mut settings,
        "first",
        |_, _, which| Ok(if which == "root" {
            vec!["B:/new".into()]
        } else {
            vec![]
        })
    ));
    assert_eq!(
        configured_directory(&settings, "CN_TAPTAP", "root"),
        Some(PathBuf::from("B:/new"))
    );
    set_directory_with_policy(
        &mut settings,
        "CN_TAPTAP",
        "root",
        "B:/new".into(),
        Some(DIRECTORY_POLICY_ONCE),
    )
    .unwrap();
    assert!(auto_repair_directories_with(
        &mut settings,
        "second",
        |_, _, which| Ok(if which == "root" {
            vec!["B:/new".into()]
        } else {
            vec![]
        })
    ));
    assert_eq!(directory_policy(&settings, "CN_TAPTAP", "root"), None);
}

#[test]
fn apx_repair_candidate_list_includes_the_current_path_for_force_repair() {
    let base = crate::staging::work_root()
        .join(format!("apx-directory-candidate-{}", uuid::Uuid::new_v4()));
    let root = base.join("game");
    let data = root.join("吉星派对_Data");
    std::fs::create_dir_all(&data).unwrap();
    let mut settings = Settings::default();
    set_directory(
        &mut settings,
        "CN_TAPTAP",
        "root",
        root.to_string_lossy().into(),
    )
    .unwrap();
    let candidates = directory_candidates(&settings, "CN_TAPTAP", "root", None).unwrap();
    assert_eq!(candidates, vec![root.to_string_lossy().into_owned()]);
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

#[test]
fn steam_test_directory_detection_resolves_the_same_install_root() {
    let root =
        crate::staging::work_root().join(format!("apx-steam-test-path-{}", uuid::Uuid::new_v4()));
    let game = root.join("steam-cn");
    std::fs::create_dir_all(game.join("AstralParty_CN_Data")).unwrap();
    let mut settings = Settings::default();
    set_directory(
        &mut settings,
        "CN_STEAM_TEST",
        "root",
        game.to_string_lossy().into(),
    )
    .unwrap();

    assert_eq!(
        platform_game_root(&settings, "CN_STEAM"),
        Some(game.clone())
    );
    assert_eq!(platform_game_root(&settings, "CN_STEAM_TEST"), Some(game));
}
