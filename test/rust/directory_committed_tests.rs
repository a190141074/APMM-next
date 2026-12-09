//! 普通游戏槽位增量与可信库版本接续的定向回归。
use super::*;
use crate::directory_observation::Observation;
use crate::file_verification::VerificationCache;
use crate::management_tests::{add, fixture, png, slot};

#[test]
fn hot_game_notification_does_not_rewrite_unchanged_library_or_touch_unrelated_candidates() {
    let (root, game, vault, mut lib) = fixture();
    let up = slot("cursor_up");
    let down = slot("cursor_down");
    let first = add(&mut lib, &vault, &up, "cursor_up.png", 90);
    let second = add(&mut lib, &vault, &up, "cursor_up_02.png", 91);
    let other = add(&mut lib, &vault, &down, "cursor_down.png", 92);
    let output = game.join("cursor_up.png");
    fs::copy(vault_path(&vault, &first), &output).unwrap();
    let mut cache = VerificationCache::default();
    let roots = vec![vault.clone(), game.clone()];
    let prior =
        Observation::collect(&roots, &mut cache, None, &[], false, || Ok(()), |_, _| {}).unwrap();
    fs::copy(vault_path(&vault, &second), &output).unwrap();
    let observed = Observation::collect(
        &roots,
        &mut cache,
        Some(&prior),
        &[output.clone()],
        false,
        || Ok(()),
        |_, _| {},
    )
    .unwrap();
    let other_before = serde_json::to_value(get_resource(
        &mut lib,
        &down.category,
        &down.hero_id,
        &down.section_key,
        &down.canonical,
    ))
    .unwrap();
    let result = synchronize_game_delta(&mut lib, &game, &observed).unwrap();
    assert!(result.changed);
    assert_eq!(
        get_resource(
            &mut lib,
            &up.category,
            &up.hero_id,
            &up.section_key,
            &up.canonical
        )
        .active_hash
        .as_deref(),
        Some(second.hash.as_str())
    );
    assert_eq!(lib.external_bindings["cursor_up.png"].hash, second.hash);
    assert_eq!(
        serde_json::to_value(get_resource(
            &mut lib,
            &down.category,
            &down.hero_id,
            &down.section_key,
            &down.canonical
        ))
        .unwrap(),
        other_before
    );
    assert_eq!(
        get_resource(
            &mut lib,
            &down.category,
            &down.hero_id,
            &down.section_key,
            &down.canonical
        )
        .files[0]
            .hash,
        other.hash
    );
    assert!(
        !synchronize_game_delta(&mut lib, &game, &observed)
            .unwrap()
            .changed
    );
    png(&output, 93);
    let unknown = Observation::collect(
        &roots,
        &mut cache,
        Some(&observed),
        &[output],
        false,
        || Ok(()),
        |_, _| {},
    )
    .unwrap();
    assert!(synchronize_game_delta(&mut lib, &game, &unknown).is_none());
    staging::remove(root).unwrap();
}

#[test]
fn committed_versions_require_exact_contiguous_chain() {
    let prefix = uuid::Uuid::new_v4().to_string();
    let a = format!("{prefix}-a");
    let b = format!("{prefix}-b");
    let c = format!("{prefix}-c");
    record(&a, &b);
    record(&b, &c);
    assert!(continues(&a, &c));
    assert!(!continues(&a, "external-version"));
    assert!(!continues("unknown-version", &c));
}

#[test]
fn deleting_unknown_game_slot_does_not_create_library_resource() {
    let (root, game, vault, mut lib) = fixture();
    let output = game.join("cursor_up.png");
    png(&output, 94);
    let roots = vec![vault, game.clone()];
    let mut cache = VerificationCache::default();
    let prior =
        Observation::collect(&roots, &mut cache, None, &[], false, || Ok(()), |_, _| {}).unwrap();
    fs::remove_file(&output).unwrap();
    let observed = Observation::collect(
        &roots,
        &mut cache,
        Some(&prior),
        &[output],
        false,
        || Ok(()),
        |_, _| {},
    )
    .unwrap();
    let before = serde_json::to_value(&lib).unwrap();
    assert!(synchronize_game_delta(&mut lib, &game, &observed).is_none());
    assert_eq!(serde_json::to_value(&lib).unwrap(), before);
    staging::remove(root).unwrap();
}

#[test]
fn hot_game_delta_preserves_case_disabled_and_conflict_semantics() {
    let (root, game, vault, mut lib) = fixture();
    let up = slot("cursor_up");
    let first = add(&mut lib, &vault, &up, "cursor_up.png", 95);
    let second = add(&mut lib, &vault, &up, "cursor_up_02.png", 96);
    let output = game.join("cursor_up.PnG");
    let disabled = game.join("cursor_up.PNG.DISABLED");
    fs::copy(vault_path(&vault, &first), &output).unwrap();
    let roots = vec![vault.clone(), game.clone()];
    let mut cache = VerificationCache::default();
    let prior =
        Observation::collect(&roots, &mut cache, None, &[], false, || Ok(()), |_, _| {}).unwrap();
    fs::remove_file(&output).unwrap();
    fs::copy(vault_path(&vault, &second), &disabled).unwrap();
    let observed = Observation::collect(
        &roots,
        &mut cache,
        Some(&prior),
        &[output.clone(), disabled.clone()],
        false,
        || Ok(()),
        |_, _| {},
    )
    .unwrap();
    assert!(
        synchronize_game_delta(&mut lib, &game, &observed)
            .unwrap()
            .changed
    );
    let resource = up.entry(&lib).unwrap();
    assert_eq!(resource.active_hash.as_deref(), Some(second.hash.as_str()));
    assert!(resource.disabled);
    fs::copy(vault_path(&vault, &first), &output).unwrap();
    let conflict = Observation::collect(
        &roots,
        &mut cache,
        Some(&observed),
        &[output],
        false,
        || Ok(()),
        |_, _| {},
    )
    .unwrap();
    assert!(
        synchronize_game_delta(&mut lib, &game, &conflict)
            .unwrap()
            .changed
    );
    let resource = up.entry(&lib).unwrap();
    assert!(resource.active_hash.is_none());
    assert!(!resource.disabled);
    staging::remove(root).unwrap();
}
