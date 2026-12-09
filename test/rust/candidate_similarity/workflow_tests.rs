//! 隔离库验证同槽范围、指纹缓存、取消、保护复核及真实回收恢复。
//! Modified by OpenAI - 2026-12-09
use super::fingerprint::calculate;
use super::store::ScanRecord;
use super::tests::image_bytes;
use super::*;
use image::ImageEncoder;

struct Fixture {
    root: PathBuf,
    data: PathBuf,
    vault: PathBuf,
    lib: Library,
}
impl Fixture {
    fn new() -> Self {
        let root = crate::staging::create("similarity-workflow").unwrap();
        let data = root.join("data");
        let vault = data.join("vault");
        fs::create_dir_all(&vault).unwrap();
        Self {
            root,
            data,
            vault,
            lib: Library::default(),
        }
    }
    fn add(&mut self, canonical: &str, name: &str, bytes: &[u8]) -> ResourceSlot {
        let slot = ResourceSlot::from_parsed(&parse_filename(canonical).unwrap());
        let hash = format!("{:x}", Sha256::digest(bytes));
        fs::write(self.vault.join(name), bytes).unwrap();
        crate::candidate_management::put_candidate(
            &mut self.lib,
            &slot,
            FileEntry {
                hash,
                ext: ".png".into(),
                source_name: name.into(),
                rel_path: name.into(),
                ..Default::default()
            },
        );
        self.save();
        slot
    }
    fn save(&self) {
        fs::write(
            self.data.join("library.json"),
            serde_json::to_vec(&self.lib).unwrap(),
        )
        .unwrap();
    }
    fn scan(&self) -> ScanRecord {
        scan::scan_at(
            &self.data,
            &self.vault,
            &self.lib,
            None,
            &AtomicBool::new(false),
            |_, _, _| {},
        )
        .unwrap()
    }
    fn finish(self) {
        crate::staging::remove(self.root).unwrap();
    }
}

#[test]
fn scan_compares_only_same_slot_and_keeps_sfw_separate() {
    let mut f = Fixture::new();
    for canonical in ["UT_HandCard_20006", "UT_HandCard_20006_sfw"] {
        let prefix = if canonical.ends_with("sfw") {
            "sfw"
        } else {
            "normal"
        };
        f.add(
            canonical,
            &format!("{prefix}-a.png"),
            &image_bytes([80, 90, 100, 255]),
        );
        f.add(
            canonical,
            &format!("{prefix}-b.png"),
            &image_bytes([81, 90, 100, 255]),
        );
    }
    let record = f.scan();
    let page = groups::page(&record, &f.lib, 95.0, 0, 50).unwrap();
    assert_eq!(page.total_groups, 2);
    assert!(page.groups.iter().all(|group| group.candidates.len() == 2));
    assert_ne!(page.groups[0].slot, page.groups[1].slot);
    let only_one = groups::page(&record, &f.lib, 95.0, 1, 1).unwrap();
    assert_eq!(only_one.groups.len(), 1);
    assert_eq!(only_one.total_groups, 2);
    f.finish();
}

#[test]
fn cross_slot_single_candidates_are_not_decoded_or_compared() {
    let mut f = Fixture::new();
    f.add("cursor_up", "one.png", &image_bytes([80, 90, 100, 255]));
    f.add("cursor_down", "two.png", &image_bytes([80, 90, 100, 255]));
    let record = f.scan();
    assert_eq!(record.scanned, 0);
    assert!(groups::page(&record, &f.lib, 95.0, 0, 50)
        .unwrap()
        .groups
        .is_empty());
    f.finish();
}

#[test]
fn second_scan_reuses_content_fingerprints_and_unchanged_cache_file() {
    let mut f = Fixture::new();
    f.add("cursor_up", "a.png", &image_bytes([80, 90, 100, 255]));
    f.add("cursor_up", "b.png", &image_bytes([81, 90, 100, 255]));
    assert_eq!(f.scan().cached, 0);
    let cache = f.data.join("cache/candidate-similarity-v1.json");
    let before = crate::file_verification::Stamp::read(&cache).unwrap();
    assert_eq!(f.scan().cached, 2);
    assert_eq!(
        crate::file_verification::Stamp::read(&cache).unwrap(),
        before
    );
    f.finish();
}

#[test]
fn scan_reports_corrupt_and_changed_files_without_mutating_the_library() {
    let mut f = Fixture::new();
    f.add("cursor_up", "a.png", &image_bytes([80, 90, 100, 255]));
    f.add("cursor_up", "bad.png", b"bad PNG");
    f.add("cursor_up", "changed.png", &image_bytes([81, 90, 100, 255]));
    let before = fs::read(f.data.join("library.json")).unwrap();
    fs::write(
        f.vault.join("changed.png"),
        image_bytes([180, 90, 100, 255]),
    )
    .unwrap();
    let record = f.scan();
    assert_eq!(record.scanned, 3);
    assert_eq!(record.skipped.len(), 2);
    assert_eq!(fs::read(f.data.join("library.json")).unwrap(), before);
    f.finish();
}

#[test]
fn cancellation_stops_at_the_file_boundary_and_preserves_payloads() {
    let mut f = Fixture::new();
    f.add("cursor_up", "a.png", &image_bytes([80, 90, 100, 255]));
    f.add("cursor_up", "b.png", &image_bytes([81, 90, 100, 255]));
    let cancel = AtomicBool::new(false);
    let record = scan::scan_at(
        &f.data,
        &f.vault,
        &f.lib,
        None,
        &cancel,
        |phase, done, _| {
            if phase == "fingerprint" && done == 1 {
                cancel.store(true, Ordering::Release);
            }
        },
    )
    .unwrap();
    assert_eq!(record.scanned, 1);
    assert!(f.vault.join("a.png").is_file() && f.vault.join("b.png").is_file());
    f.finish();
}

#[test]
fn same_pixels_different_png_encoding_are_labeled_without_conflating_dimensions() {
    let bytes = image_bytes([80, 90, 100, 255]);
    let image = image::load_from_memory(&bytes).unwrap().to_rgba8();
    let mut reencoded = Vec::new();
    image::codecs::png::PngEncoder::new_with_quality(
        &mut reencoded,
        image::codecs::png::CompressionType::Best,
        image::codecs::png::FilterType::NoFilter,
    )
    .write_image(
        image.as_raw(),
        image.width(),
        image.height(),
        image::ExtendedColorType::Rgba8,
    )
    .unwrap();
    assert_ne!(bytes, reencoded);
    assert_eq!(
        calculate(&bytes).unwrap().pixels,
        calculate(&reencoded).unwrap().pixels
    );
    let mut f = Fixture::new();
    f.add("cursor_up", "a.png", &bytes);
    f.add("cursor_up", "b.png", &reencoded);
    let page = groups::page(&f.scan(), &f.lib, 100.0, 0, 50).unwrap();
    assert_eq!(page.groups.len(), 1);
    assert!(page.groups[0]
        .candidates
        .iter()
        .all(|candidate| candidate.kind == "pixels"));
    f.finish();
}

#[test]
fn cleanup_rechecks_active_presets_disabled_and_last_survivor_before_any_commit() {
    let mut f = Fixture::new();
    let slot = f.add("cursor_up", "a.png", &image_bytes([80, 90, 100, 255]));
    f.add("cursor_up", "b.png", &image_bytes([81, 90, 100, 255]));
    let record = f.scan();
    let ids = record
        .items
        .iter()
        .map(|item| item.candidate.id.clone())
        .collect::<Vec<_>>();
    let hash = record.items[0].candidate.hash.clone();
    let selected = clean::CleanArgs {
        scan_id: record.id.clone(),
        threshold: 95.0,
        candidate_ids: ids,
    };
    assert!(clean::validate_selection(&record, &f.lib, &selected).is_err());
    get_resource(
        &mut f.lib,
        &slot.category,
        &slot.hero_id,
        &slot.section_key,
        &slot.canonical,
    )
    .active_hash = Some(hash.clone());
    assert!(clean::remove_one_at(
        &record,
        &mut f.lib,
        95.0,
        &record.items[0].candidate.id,
        |_| panic!("不得提交")
    )
    .is_err());
    get_resource(
        &mut f.lib,
        &slot.category,
        &slot.hero_id,
        &slot.section_key,
        &slot.canonical,
    )
    .active_hash = None;
    f.lib.settings.presets.push(GlobalPreset {
        name: "保护预设".into(),
        items: vec![crate::management_types::PresetItem {
            category: slot.category.clone(),
            hero_id: slot.hero_id.clone(),
            section_key: slot.section_key.clone(),
            canonical: slot.canonical.clone(),
            hash,
            ..Default::default()
        }],
        ..Default::default()
    });
    assert!(clean::remove_one_at(
        &record,
        &mut f.lib,
        95.0,
        &record.items[0].candidate.id,
        |_| panic!("不得提交")
    )
    .is_err());
    f.lib.settings.presets.clear();
    get_resource(
        &mut f.lib,
        &slot.category,
        &slot.hero_id,
        &slot.section_key,
        &slot.canonical,
    )
    .disabled = true;
    assert!(clean::remove_one_at(
        &record,
        &mut f.lib,
        95.0,
        &record.items[0].candidate.id,
        |_| panic!("不得提交")
    )
    .is_err());
    f.finish();
}

#[test]
fn cleanup_moves_one_candidate_to_real_trash_and_existing_restore_recovers_it() {
    let mut f = Fixture::new();
    let a = image_bytes([80, 90, 100, 255]);
    let slot = f.add("cursor_up", "a.png", &a);
    f.add("cursor_up", "b.png", &image_bytes([81, 90, 100, 255]));
    let record = f.scan();
    let chosen = record
        .items
        .iter()
        .find(|item| item.candidate.source_name == "a.png")
        .unwrap();
    let trash = clean::remove_one_at(&record, &mut f.lib, 95.0, &chosen.candidate.id, |updated| {
        fs::write(
            f.data.join("library.json"),
            serde_json::to_vec(updated).unwrap(),
        )
        .map_err(|error| error.to_string())
    })
    .unwrap();
    assert!(!f.vault.join("a.png").exists());
    assert_eq!(slot.entry(&f.lib).unwrap().files.len(), 1);
    assert!(groups::page(&record, &f.lib, 95.0, 0, 50)
        .unwrap()
        .groups
        .is_empty());
    let other = record
        .items
        .iter()
        .find(|item| item.candidate.source_name == "b.png")
        .unwrap();
    assert!(
        clean::remove_one_at(&record, &mut f.lib, 95.0, &other.candidate.id, |_| panic!(
            "不得清空槽位"
        ))
        .is_err()
    );
    crate::candidate_trash::restore_at(&f.data, &f.vault, &mut f.lib, &trash.id, |updated| {
        fs::write(
            f.data.join("library.json"),
            serde_json::to_vec(updated).unwrap(),
        )
        .map_err(|error| error.to_string())
    })
    .unwrap();
    assert_eq!(fs::read(f.vault.join("a.png")).unwrap(), a);
    assert_eq!(slot.entry(&f.lib).unwrap().files.len(), 2);
    f.finish();
}

#[test]
fn cleanup_rejects_source_changes_and_external_game_use_even_if_index_has_not_synced() {
    let mut f = Fixture::new();
    let a = image_bytes([80, 90, 100, 255]);
    f.add("cursor_up", "a.png", &a);
    f.add("cursor_up", "b.png", &image_bytes([81, 90, 100, 255]));
    let record = f.scan();
    let chosen = record
        .items
        .iter()
        .find(|item| item.candidate.source_name == "a.png")
        .unwrap();
    let game = f.root.join("game");
    fs::create_dir(&game).unwrap();
    fs::write(game.join("cursor_up.png"), &a).unwrap();
    f.lib.settings.modimg_path = game.to_string_lossy().into_owned();
    assert!(
        clean::remove_one_at(&record, &mut f.lib, 95.0, &chosen.candidate.id, |_| panic!(
            "不得提交"
        ))
        .unwrap_err()
        .contains("游戏槽位")
    );
    f.lib.settings.modimg_path.clear();
    fs::write(f.vault.join("a.png"), image_bytes([180, 90, 100, 255])).unwrap();
    assert!(
        clean::remove_one_at(&record, &mut f.lib, 95.0, &chosen.candidate.id, |_| panic!(
            "不得提交"
        ))
        .is_err()
    );
    f.finish();
}

#[test]
fn result_pagination_rejects_invalid_threshold_and_unbounded_limits() {
    let mut f = Fixture::new();
    f.add("cursor_up", "a.png", &image_bytes([80, 90, 100, 255]));
    f.add("cursor_up", "b.png", &image_bytes([81, 90, 100, 255]));
    let record = f.scan();
    assert!(groups::page(&record, &f.lib, f64::NAN, 0, 50).is_err());
    assert!(groups::page(&record, &f.lib, 95.0, 0, 101).is_err());
    assert!(store::get(&record.id, &f.data).is_err());
    let record = store::insert(record).unwrap();
    assert_eq!(store::get(&record.id, &f.data).unwrap().id, record.id);
    f.finish();
}

#[test]
fn existing_results_refresh_protection_after_the_scan_without_redecoding_images() {
    let mut f = Fixture::new();
    let slot = f.add("cursor_up", "a.png", &image_bytes([80, 90, 100, 255]));
    f.add("cursor_up", "b.png", &image_bytes([81, 90, 100, 255]));
    let record = f.scan();
    assert!(
        groups::page(&record, &f.lib, 95.0, 0, 50).unwrap().groups[0]
            .candidates
            .iter()
            .all(|item| item.protected_reasons.is_empty())
    );
    let hash = record.items[0].candidate.hash.clone();
    get_resource(
        &mut f.lib,
        &slot.category,
        &slot.hero_id,
        &slot.section_key,
        &slot.canonical,
    )
    .active_hash = Some(hash.clone());
    f.lib.settings.presets.push(GlobalPreset {
        name: "新增引用".into(),
        items: vec![crate::management_types::PresetItem {
            category: slot.category.clone(),
            hero_id: slot.hero_id.clone(),
            section_key: slot.section_key.clone(),
            canonical: slot.canonical.clone(),
            hash: hash.clone(),
            ..Default::default()
        }],
        ..Default::default()
    });
    let page = groups::page(&record, &f.lib, 95.0, 0, 50).unwrap();
    let item = page.groups[0]
        .candidates
        .iter()
        .find(|item| item.hash == hash)
        .unwrap();
    assert!(item
        .protected_reasons
        .iter()
        .any(|reason| reason == "当前应用"));
    assert!(item
        .protected_reasons
        .iter()
        .any(|reason| reason.contains("新增引用")));
    f.finish();
}

#[test]
fn cache_algorithm_version_changes_force_new_fingerprints() {
    let mut f = Fixture::new();
    f.add("cursor_up", "a.png", &image_bytes([80, 90, 100, 255]));
    f.add("cursor_up", "b.png", &image_bytes([81, 90, 100, 255]));
    f.scan();
    let path = f.data.join("cache/candidate-similarity-v1.json");
    let mut cache: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
    cache["algorithm"] = serde_json::json!(999);
    fs::write(path, serde_json::to_vec(&cache).unwrap()).unwrap();
    assert_eq!(f.scan().cached, 0);
    f.finish();
}

#[cfg(windows)]
#[test]
fn committed_cleanup_with_a_locked_progress_file_remains_a_success_fact_and_recovers() {
    use std::os::windows::fs::OpenOptionsExt;
    let mut f = Fixture::new();
    f.add("cursor_up", "a.png", &image_bytes([80, 90, 100, 255]));
    f.add("cursor_up", "b.png", &image_bytes([81, 90, 100, 255]));
    let record = f.scan();
    let chosen = record
        .items
        .iter()
        .find(|item| item.candidate.source_name == "a.png")
        .unwrap();
    let locked = Mutex::new(None);
    let outcome =
        clean::remove_one_at(&record, &mut f.lib, 95.0, &chosen.candidate.id, |updated| {
            fs::write(
                f.data.join("library.json"),
                serde_json::to_vec(updated).unwrap(),
            )
            .unwrap();
            let directory = fs::read_dir(f.data.join("recycle-bin"))
                .unwrap()
                .next()
                .unwrap()
                .unwrap()
                .path();
            let file = fs::OpenOptions::new()
                .read(true)
                .share_mode(1)
                .open(directory.join("state.json"))
                .unwrap();
            *locked.lock().unwrap() = Some(file);
            Ok(())
        });
    assert!(outcome.is_err());
    assert!(clean::committed_after_error(
        &record,
        &f.lib,
        &chosen.slot,
        &chosen.candidate.hash
    ));
    drop(locked.into_inner().unwrap());
    crate::candidate_trash::recover_at(&f.data, &f.vault, &f.lib).unwrap();
    assert!(!f.vault.join("a.png").exists());
    assert!(f.vault.join("b.png").is_file());
    f.finish();
}
