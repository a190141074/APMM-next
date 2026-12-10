//! 预设捕获验证覆盖实际冲突、取消、保存回滚和大量候选的观察复用。
use super::*;
use crate::directory_observation::Observation;
use crate::file_verification::VerificationCache;
use crate::management_tests::{add, fixture, png, slot};

#[test]
fn preset_analysis_returns_the_catalog_revision_used_for_its_slots() {
    let lib = Library::default();
    let preset = GlobalPreset {
        scope: "local".into(),
        ..Default::default()
    };
    let result = preview_with(
        &lib,
        &preset,
        Path::new("fixture-vault"),
        Path::new("fixture-game"),
        Vec::new(),
    );
    assert_eq!(
        serde_json::to_value(result).unwrap()["catalogRevision"].as_str(),
        Some(crate::resource_index::current().revision.as_str())
    );
}

fn observe(vault: &Path, game: &Path) -> Observation {
    crate::directory_observation::full(vault, game, || Ok(())).unwrap()
}

#[test]
fn preset_capture_multiple_library_candidates_keeps_the_single_actual_file() {
    let (root, game, vault, mut lib) = fixture();
    let slot = slot("cursor_up");
    add(&mut lib, &vault, &slot, "other.png", 25);
    let chosen = add(&mut lib, &vault, &slot, "chosen.png", 26);
    png(&game.join("cursor_up.png"), 26);
    let observation = observe(&vault, &game);
    let captured = capture_observed(
        &lib,
        "local".into(),
        vec![slot],
        "搭配".into(),
        observation.root(&game).unwrap(),
        || Ok(()),
    )
    .unwrap();
    assert_eq!(captured.items[0].hash, chosen.hash);
    assert_eq!(captured.items[0].display_name, "chosen.png");
    staging::remove(root).unwrap();
}

#[test]
fn preset_capture_observation_rejects_actual_conflict_and_invalid_png() {
    let (root, game, vault, lib) = fixture();
    let slot = slot("UT_HandCard_10007");
    png(&game.join("UT_HandCard_10007.png"), 25);
    png(&game.join("UT_HandCard_10007_02.png"), 26);
    let observation = observe(&vault, &game);
    let conflict = capture_observed(
        &lib,
        "local".into(),
        vec![slot.clone()],
        "搭配".into(),
        observation.root(&game).unwrap(),
        || Ok(()),
    )
    .unwrap_err();
    assert!(conflict.contains("游戏槽位存在多个文件"));
    fs::remove_file(game.join("UT_HandCard_10007_02.png")).unwrap();
    fs::write(game.join("UT_HandCard_10007.png"), b"broken png").unwrap();
    let observation = observe(&vault, &game);
    assert!(capture_observed(
        &lib,
        "local".into(),
        vec![slot],
        "搭配".into(),
        observation.root(&game).unwrap(),
        || Ok(())
    )
    .is_err());
    assert!(lib.settings.presets.is_empty());
    staging::remove(root).unwrap();
}

#[test]
fn preset_capture_cancel_and_persistence_failure_leave_no_saved_preset() {
    let (root, game, vault, mut lib) = fixture();
    let slot = slot("cursor_up");
    png(&game.join("cursor_up.png"), 25);
    let observation = observe(&vault, &game);
    assert!(capture_observed(
        &lib,
        "local".into(),
        vec![slot.clone()],
        "搭配".into(),
        observation.root(&game).unwrap(),
        || Err("已取消".into())
    )
    .is_err());
    assert!(lib.settings.presets.is_empty());
    let captured = capture_observed(
        &lib,
        "local".into(),
        vec![slot],
        "搭配".into(),
        observation.root(&game).unwrap(),
        || Ok(()),
    )
    .unwrap();
    let saved_before = serde_json::to_value(&lib).unwrap();
    assert_eq!(
        store_capture(&mut lib, captured, |_| Err("保存失败".into())).unwrap_err(),
        "保存失败"
    );
    assert_eq!(serde_json::to_value(&lib).unwrap(), saved_before);
    staging::remove(root).unwrap();
}

#[test]
fn preset_capture_reuses_vault_checks_and_hashes_each_actual_game_file_once() {
    let (root, game, vault, mut lib) = fixture();
    let slot = slot("cursor_up");
    for color in 0..128 {
        add(
            &mut lib,
            &vault,
            &slot,
            &format!("candidate-{color}.png"),
            color,
        );
    }
    png(&game.join("cursor_up.png"), 25);
    let roots = vec![vault.clone(), game.clone()];
    let mut cache = VerificationCache::default();
    let initial =
        Observation::collect(&roots, &mut cache, None, &[], true, || Ok(()), |_, _| {}).unwrap();
    assert_eq!(initial.stats.content_reads, 129);
    let started = std::time::Instant::now();
    let captured = Observation::collect(
        &roots,
        &mut cache,
        None,
        &[game.clone()],
        false,
        || Ok(()),
        |_, _| {},
    )
    .unwrap();
    assert_eq!(captured.stats.content_reads, 1);
    assert_eq!(captured.stats.reused, 128);
    let preset = capture_observed(
        &lib,
        "local".into(),
        vec![slot],
        "搭配".into(),
        captured.root(&game).unwrap(),
        || Ok(()),
    )
    .unwrap();
    assert_eq!(preset.items.len(), 1);
    println!(
        "preset fixture: 128 candidates, {} ms, {} content read, {} cached files",
        started.elapsed().as_millis(),
        captured.stats.content_reads,
        captured.stats.reused
    );
    png(&game.join("cursor_up.png"), 27);
    assert!(!crate::directory_scan::can_commit(&lib, &lib, &captured));
    staging::remove(root).unwrap();
}
