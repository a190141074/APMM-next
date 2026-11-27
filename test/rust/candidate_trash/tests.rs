//! 使用隔离库、游戏与文件锁验证回收行为，不触碰实际用户数据。
// 修改记录：2026-11-26，补充恢复发布与收尾凭据边界回归。
// 修改记录：2026-11-27，接入仅测试编译的真实回收中断导出器。
use super::*;
struct Fixture {
    data: PathBuf,
    vault: PathBuf,
    lib: Library,
    slot: ResourceSlot,
    hash: String,
}
impl Fixture {
    fn new() -> Self {
        let root = crate::staging::create("candidate-trash-test").unwrap();
        let data = root.join("data");
        let vault = data.join("vault");
        fs::create_dir_all(&vault).unwrap();
        fs::write(vault.join("shared.png"), b"candidate bytes").unwrap();
        let hash = sha256_file(&vault.join("shared.png")).unwrap();
        let slot = ResourceSlot {
            category: "cursor".into(),
            hero_id: "cursor".into(),
            section_key: "cursor".into(),
            canonical: "cursor_up".into(),
        };
        let mut lib = Library::default();
        let file = FileEntry {
            hash: hash.clone(),
            ext: ".png".into(),
            source_name: "原显示名.png".into(),
            rel_path: "shared.png".into(),
            info: crate::management_types::CandidateInfo {
                note: "私人备注".into(),
                ..Default::default()
            },
            ..Default::default()
        };
        get_resource(
            &mut lib,
            &slot.category,
            &slot.hero_id,
            &slot.section_key,
            &slot.canonical,
        )
        .files
        .push(file);
        fs::write(data.join("library.json"), serde_json::to_vec(&lib).unwrap()).unwrap();
        Self {
            data,
            vault,
            lib,
            slot,
            hash,
        }
    }
    fn saved(data: &Path, lib: &Library) -> Result<(), String> {
        fs::write(data.join("library.json"), serde_json::to_vec(lib).unwrap())
            .map_err(|e| e.to_string())
    }
    fn remove(&mut self) -> TrashRecord {
        let data = self.data.clone();
        remove_at(
            &self.data,
            &self.vault,
            &mut self.lib,
            &self.slot,
            &self.hash,
            |lib, _| Self::saved(&data, lib),
        )
        .unwrap()
    }
}
#[test]
fn candidate_trash_last_reference_survives_restart_and_restores_metadata() {
    let mut f = Fixture::new();
    let record = f.remove();
    assert!(!f.vault.join("shared.png").exists());
    let mut loaded: Library =
        serde_json::from_slice(&fs::read(f.data.join("library.json")).unwrap()).unwrap();
    recover_at(&f.data, &f.vault, &loaded).unwrap();
    restore_at(&f.data, &f.vault, &mut loaded, &record.id, |lib| {
        Fixture::saved(&f.data, lib)
    })
    .unwrap();
    assert_eq!(
        fs::read(f.vault.join("shared.png")).unwrap(),
        b"candidate bytes"
    );
    let file = crate::candidate_management::file_mut(&mut loaded, &f.slot, &f.hash).unwrap();
    assert_eq!(file.source_name, "原显示名.png");
    assert_eq!(file.info.note, "私人备注");
    restore_at(&f.data, &f.vault, &mut loaded, &record.id, |lib| {
        Fixture::saved(&f.data, lib)
    })
    .unwrap();
    assert_eq!(
        get_resource(
            &mut loaded,
            &f.slot.category,
            &f.slot.hero_id,
            &f.slot.section_key,
            &f.slot.canonical
        )
        .files
        .len(),
        1
    );
}
#[test]
fn candidate_trash_shared_path_is_retained_for_other_candidates() {
    let mut f = Fixture::new();
    let file = crate::candidate_management::file_mut(&mut f.lib, &f.slot, &f.hash)
        .unwrap()
        .clone();
    get_resource(&mut f.lib, "cursor", "cursor", "cursor", "cursor_down")
        .files
        .push(file);
    f.remove();
    assert!(f.vault.join("shared.png").is_file());
    assert_eq!(
        get_resource(&mut f.lib, "cursor", "cursor", "cursor", "cursor_down")
            .files
            .len(),
        1
    );
}
#[test]
fn candidate_trash_library_failure_restores_original_and_candidate() {
    let mut f = Fixture::new();
    let error = remove_at(&f.data, &f.vault, &mut f.lib, &f.slot, &f.hash, |_, _| {
        Err("模拟库失败".into())
    })
    .unwrap_err();
    assert!(
        error.contains("模拟库失败"),
        "必须到达真实库提交失败分支：{error}"
    );
    assert_eq!(
        fs::read(f.vault.join("shared.png")).unwrap(),
        b"candidate bytes"
    );
    assert!(crate::candidate_management::file_mut(&mut f.lib, &f.slot, &f.hash).is_ok());
}
#[test]
fn candidate_trash_active_removal_uses_existing_game_transaction_and_rolls_back() {
    let mut f = Fixture::new();
    let game = f.data.parent().unwrap().join("game");
    fs::create_dir(&game).unwrap();
    fs::write(game.join("cursor_up.png"), b"applied").unwrap();
    get_resource(&mut f.lib, "cursor", "cursor", "cursor", "cursor_up").active_hash =
        Some(f.hash.clone());
    Fixture::saved(&f.data, &f.lib).unwrap();
    let result = remove_at(
        &f.data,
        &f.vault,
        &mut f.lib,
        &f.slot,
        &f.hash,
        |_, active| {
            assert!(active);
            crate::resource_transaction::apply_at(
                &f.data,
                &game,
                &[("cursor_up".into(), None)],
                || Err("模拟库失败".into()),
            )
        },
    );
    assert!(result.unwrap_err().contains("模拟库失败"));
    assert_eq!(fs::read(game.join("cursor_up.png")).unwrap(), b"applied");
    assert!(f.vault.join("shared.png").exists());
}
#[test]
fn candidate_trash_restore_refuses_an_occupied_different_file() {
    let mut f = Fixture::new();
    let record = f.remove();
    fs::write(f.vault.join("shared.png"), b"external").unwrap();
    assert!(
        restore_at(&f.data, &f.vault, &mut f.lib, &record.id, |lib| {
            Fixture::saved(&f.data, lib)
        })
        .is_err()
    );
    assert_eq!(fs::read(f.vault.join("shared.png")).unwrap(), b"external");
}
#[test]
fn candidate_trash_interruption_before_commit_rolls_back_from_durable_record() {
    let mut f = Fixture::new();
    assert!(std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let _ = remove_at(&f.data, &f.vault, &mut f.lib, &f.slot, &f.hash, |_, _| {
            panic!("中断")
        });
    }))
    .is_err());
    recover_at(&f.data, &f.vault, &f.lib).unwrap();
    assert_eq!(
        fs::read(f.vault.join("shared.png")).unwrap(),
        b"candidate bytes"
    );
    recover_at(&f.data, &f.vault, &f.lib).unwrap();
}
#[cfg(windows)]
#[test]
fn candidate_trash_cleanup_retry_refuses_replaced_file_identity() {
    use std::os::windows::fs::OpenOptionsExt;
    let mut f = Fixture::new();
    let lock = std::cell::RefCell::new(None);
    let record = remove_at(&f.data, &f.vault, &mut f.lib, &f.slot, &f.hash, |lib, _| {
        let quarantine = fs::read_dir(&f.vault)
            .unwrap()
            .map(|e| e.unwrap().path())
            .find(|p| p.extension().is_some_and(|e| e == "payload"))
            .unwrap();
        *lock.borrow_mut() = Some(
            fs::OpenOptions::new()
                .read(true)
                .share_mode(0)
                .open(&quarantine)
                .unwrap(),
        );
        Fixture::saved(&f.data, lib)
    })
    .unwrap();
    assert_eq!(record.status, "cleanup-pending");
    drop(lock.into_inner());
    let quarantine = fs::read_dir(&f.vault)
        .unwrap()
        .map(|e| e.unwrap().path())
        .find(|p| p.extension().is_some_and(|e| e == "payload"))
        .unwrap();
    let bytes = fs::read(&quarantine).unwrap();
    fs::remove_file(&quarantine).unwrap();
    fs::write(&quarantine, bytes).unwrap();
    assert!(retry_cleanup_at(&f.data, &f.vault, &f.lib, &record.id).is_err());
    assert!(quarantine.is_file());
}

#[path = "boundary_tests.rs"]
mod boundary_tests;
#[path = "native_fixture_tests.rs"]
mod native_fixture_tests;
