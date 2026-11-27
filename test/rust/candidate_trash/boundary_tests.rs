//! 回收中断与凭据边界测试，只使用任务工作盘隔离夹具。
// 修改记录：2026-11-27，补充活动游戏文件独占锁的诊断与材料保留回归。
use super::*;

#[cfg(windows)]
#[test]
fn candidate_trash_active_game_lock_preserves_files_and_reports_unplanned_materials() {
    use std::os::windows::fs::OpenOptionsExt;
    let mut f = Fixture::new();
    let game = f.data.parent().unwrap().join("modimg");
    fs::create_dir(&game).unwrap();
    let game_file = game.join("cursor_up.png");
    fs::write(&game_file, b"active game bytes").unwrap();
    let game_path = game_file.canonicalize().unwrap();
    let game_identity = crate::directory_files::file_identity(&game_file).unwrap();
    let source = f.vault.join("shared.png");
    let source_identity = identity(&source).unwrap();
    get_resource(
        &mut f.lib,
        &f.slot.category,
        &f.slot.hero_id,
        &f.slot.section_key,
        &f.slot.canonical,
    )
    .active_hash = Some(f.hash.clone());
    Fixture::saved(&f.data, &f.lib).unwrap();
    let library_bytes = fs::read(f.data.join("library.json")).unwrap();
    let library = token(&f.lib).unwrap();
    let lock = fs::OpenOptions::new()
        .read(true)
        .share_mode(0)
        .open(&game_file)
        .unwrap();
    let reason = fs::File::open(&game_file).unwrap_err().to_string();
    let data = f.data.clone();
    let error = remove_at(
        &f.data,
        &f.vault,
        &mut f.lib,
        &f.slot,
        &f.hash,
        |lib, active| {
            assert!(active);
            crate::resource_transaction::apply_at(
                &data,
                &game,
                &[("cursor_up".into(), None)],
                || Fixture::saved(&data, lib),
            )
        },
    )
    .unwrap_err();
    drop(lock);
    eprintln!("活动游戏文件锁诊断：{error}");
    assert_eq!(token(&f.lib).unwrap(), library);
    assert_eq!(
        fs::read(f.data.join("library.json")).unwrap(),
        library_bytes
    );
    assert_eq!(fs::read(&source).unwrap(), b"candidate bytes");
    assert_eq!(identity(&source).unwrap(), source_identity);
    assert_eq!(fs::read(&game_file).unwrap(), b"active game bytes");
    assert_eq!(
        crate::directory_files::file_identity(&game_file).unwrap(),
        game_identity
    );
    let pending = f.data.join("resource-transactions/pending");
    let stage = game.join(".apmm-resource-transaction");
    assert!(pending.is_dir());
    assert!(!pending.join("plan.json").exists());
    assert!(stage.is_dir());
    assert!(crate::resource_journal::recover(&f.data).is_err());
    assert!(pending.is_dir());
    assert!(stage.is_dir());
    let rows = list_at(&f.data, &f.vault).unwrap();
    assert_eq!(rows[0].status, "aborted");
    assert!(!rows[0].can_retry_cleanup);
    assert!(retry_cleanup_at(&f.data, &f.vault, &f.lib, &rows[0].id)
        .unwrap_err()
        .contains("没有可重试的收尾操作"));
    assert!(error.contains(game_path.to_str().unwrap()), "{error}");
    assert!(error.contains(&reason), "{error}");
    assert!(error.contains("尚未进入游戏文件发布"), "{error}");
    assert!(error.contains("准备材料缺少持久计划"), "{error}");
    assert!(error.contains("不能直接重试"), "{error}");
    assert!(error.contains(pending.to_str().unwrap()), "{error}");
    assert!(error.contains(stage.to_str().unwrap()), "{error}");
}

fn interrupted(f: &mut Fixture) -> String {
    assert!(std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let _ = remove_at(&f.data, &f.vault, &mut f.lib, &f.slot, &f.hash, |_, _| {
            panic!("提交前中断")
        });
    }))
    .is_err());
    ids(&f.data).unwrap().into_iter().next().unwrap()
}

#[test]
fn candidate_trash_prepared_without_state_rolls_back_and_is_not_scanned() {
    let mut f = Fixture::new();
    let id = interrupted(&mut f);
    assert!(crate::directory_files::images_under(&f.vault)
        .unwrap()
        .is_empty());
    fs::remove_file(directory(&f.data, &id).unwrap().join("state.json")).unwrap();
    recover_at(&f.data, &f.vault, &f.lib).unwrap();
    assert_eq!(
        fs::read(f.vault.join("shared.png")).unwrap(),
        b"candidate bytes"
    );
}

#[test]
fn candidate_trash_restore_staged_before_publication_can_roll_back() {
    let mut f = Fixture::new();
    let record = f.remove();
    let (intent, mut state) = load(&f.data, &f.vault, &record.id).unwrap();
    let stage = f.vault.join(format!(".apmm-restore-{}.payload", record.id));
    crate::staging::copy_new(&payload(&f.data, &record.id).unwrap(), &stage).unwrap();
    state.status = "restoring".into();
    state.restore_before = Some(token(&f.lib).unwrap());
    state.restore_created = evidence(&stage).unwrap();
    state.restore_after = None;
    state.restore_existing = false;
    save(&f.data, &record.id, &state).unwrap();
    recover_at(&f.data, &f.vault, &f.lib).unwrap();
    assert!(!stage.exists());
    assert!(!f.vault.join("shared.png").exists());
    assert_eq!(list_at(&f.data, &f.vault).unwrap()[0].status, "ready");
    assert_eq!(intent.candidate.info.note, "私人备注");
}

#[test]
fn candidate_trash_restore_failure_preserves_existing_same_bytes_and_metadata() {
    let mut f = Fixture::new();
    let record = f.remove();
    fs::write(f.vault.join("shared.png"), b"candidate bytes").unwrap();
    let before = identity(&f.vault.join("shared.png")).unwrap();
    let error = restore_at(&f.data, &f.vault, &mut f.lib, &record.id, |_| {
        Err("模拟恢复库失败".into())
    })
    .unwrap_err();
    assert!(error.contains("模拟恢复库失败"));
    assert_eq!(identity(&f.vault.join("shared.png")).unwrap(), before);
    assert!(resource(&f.lib, &f.slot).unwrap().files.is_empty());
}

#[test]
fn candidate_trash_restore_committed_but_target_replaced_is_not_idempotent_success() {
    let mut f = Fixture::new();
    let record = f.remove();
    restore_at(&f.data, &f.vault, &mut f.lib, &record.id, |lib| {
        Fixture::saved(&f.data, lib)
    })
    .unwrap();
    fs::write(f.vault.join("shared.png"), b"external bytes").unwrap();
    assert!(
        restore_at(&f.data, &f.vault, &mut f.lib, &record.id, |_| panic!(
            "不能再次提交"
        ))
        .is_err()
    );
    assert_eq!(
        fs::read(f.vault.join("shared.png")).unwrap(),
        b"external bytes"
    );
}

#[test]
fn candidate_trash_restore_interrupted_commit_undoes_only_its_created_file() {
    let mut f = Fixture::new();
    let record = f.remove();
    assert!(std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let _ = restore_at(&f.data, &f.vault, &mut f.lib, &record.id, |_| {
            panic!("恢复提交中断")
        });
    }))
    .is_err());
    assert!(f.vault.join("shared.png").is_file());
    recover_at(&f.data, &f.vault, &f.lib).unwrap();
    assert!(!f.vault.join("shared.png").exists());
    recover_at(&f.data, &f.vault, &f.lib).unwrap();
}

#[test]
fn candidate_trash_restore_recovery_requires_a_commit_receipt() {
    let mut f = Fixture::new();
    let record = f.remove();
    let before = token(&f.lib).unwrap();
    restore_at(&f.data, &f.vault, &mut f.lib, &record.id, |lib| {
        Fixture::saved(&f.data, lib)
    })
    .unwrap();
    let (_, mut state) = load(&f.data, &f.vault, &record.id).unwrap();
    state.status = "restoring".into();
    state.restore_before = Some(before);
    state.restore_after = None;
    save(&f.data, &record.id, &state).unwrap();
    assert!(recover_at(&f.data, &f.vault, &f.lib).is_err());
    assert_eq!(
        fs::read(f.vault.join("shared.png")).unwrap(),
        b"candidate bytes"
    );
}

#[test]
fn candidate_trash_restore_recovery_rejects_replaced_committed_target() {
    let mut f = Fixture::new();
    let record = f.remove();
    restore_at(&f.data, &f.vault, &mut f.lib, &record.id, |lib| {
        Fixture::saved(&f.data, lib)
    })
    .unwrap();
    let (_, mut state) = load(&f.data, &f.vault, &record.id).unwrap();
    state.status = "restoring".into();
    save(&f.data, &record.id, &state).unwrap();
    fs::write(f.vault.join("shared.png"), b"external bytes").unwrap();
    assert!(recover_at(&f.data, &f.vault, &f.lib).is_err());
    assert_eq!(
        fs::read(f.vault.join("shared.png")).unwrap(),
        b"external bytes"
    );
}

#[test]
fn candidate_trash_restore_rollback_preserves_a_replaced_target() {
    let mut f = Fixture::new();
    let record = f.remove();
    assert!(std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        let _ = restore_at(&f.data, &f.vault, &mut f.lib, &record.id, |_| {
            panic!("恢复提交中断")
        });
    }))
    .is_err());
    fs::write(f.vault.join("shared.png"), b"external bytes").unwrap();
    assert!(recover_at(&f.data, &f.vault, &f.lib).is_err());
    assert_eq!(
        fs::read(f.vault.join("shared.png")).unwrap(),
        b"external bytes"
    );
    assert!(payload(&f.data, &record.id).unwrap().is_file());
}

#[test]
fn candidate_trash_corrupt_credentials_preserve_materials_and_disable_actions() {
    let mut f = Fixture::new();
    let record = f.remove();
    fs::write(
        directory(&f.data, &record.id).unwrap().join("intent.json"),
        b"broken",
    )
    .unwrap();
    assert!(retry_cleanup_at(&f.data, &f.vault, &f.lib, &record.id).is_err());
    assert!(
        restore_at(&f.data, &f.vault, &mut f.lib, &record.id, |_| panic!(
            "坏凭据不能提交"
        ))
        .is_err()
    );
    let rows = list_at(&f.data, &f.vault).unwrap();
    assert!(!rows[0].can_restore);
    assert!(!rows[0].can_retry_cleanup);
    assert!(payload(&f.data, &record.id).unwrap().is_file());
}

#[test]
fn candidate_trash_replaced_vault_root_is_rejected() {
    let mut f = Fixture::new();
    let record = f.remove();
    let old = f.data.join("old-vault");
    fs::rename(&f.vault, &old).unwrap();
    fs::create_dir(&f.vault).unwrap();
    assert!(
        restore_at(&f.data, &f.vault, &mut f.lib, &record.id, |_| panic!(
            "换根不能提交"
        ))
        .is_err()
    );
    assert!(!f.vault.join("shared.png").exists());
}

#[cfg(windows)]
fn pending(f: &mut Fixture) -> String {
    use std::os::windows::fs::OpenOptionsExt;
    let lock = std::cell::RefCell::new(None);
    let record = remove_at(&f.data, &f.vault, &mut f.lib, &f.slot, &f.hash, |lib, _| {
        let path = fs::read_dir(&f.vault)
            .unwrap()
            .map(|e| e.unwrap().path())
            .find(|p| p.extension().is_some_and(|e| e == "payload"))
            .unwrap();
        *lock.borrow_mut() = Some(
            fs::OpenOptions::new()
                .read(true)
                .share_mode(0)
                .open(&path)
                .unwrap(),
        );
        Fixture::saved(&f.data, lib)
    })
    .unwrap();
    assert_eq!(record.status, "cleanup-pending");
    assert!(record.can_retry_cleanup);
    drop(lock.into_inner());
    record.id
}

#[cfg(windows)]
#[test]
fn candidate_trash_cleanup_retry_is_idempotent_and_payload_is_retained() {
    let mut f = Fixture::new();
    let id = pending(&mut f);
    retry_cleanup_at(&f.data, &f.vault, &f.lib, &id).unwrap();
    retry_cleanup_at(&f.data, &f.vault, &f.lib, &id).unwrap();
    assert!(payload(&f.data, &id).unwrap().is_file());
    assert!(fs::read_dir(&f.vault).unwrap().next().is_none());
}

#[cfg(windows)]
#[test]
fn candidate_trash_restored_pending_cleanup_remains_retryable() {
    let mut f = Fixture::new();
    let id = pending(&mut f);
    restore_at(&f.data, &f.vault, &mut f.lib, &id, |lib| {
        Fixture::saved(&f.data, lib)
    })
    .unwrap();
    let rows = list_at(&f.data, &f.vault).unwrap();
    assert_eq!(rows[0].status, "restored-pending-cleanup");
    assert!(rows[0].can_retry_cleanup);
    retry_cleanup_at(&f.data, &f.vault, &f.lib, &id).unwrap();
    assert_eq!(
        fs::read(f.vault.join("shared.png")).unwrap(),
        b"candidate bytes"
    );
}

#[cfg(windows)]
#[test]
fn candidate_trash_restored_cleanup_retry_is_idempotent() {
    let mut f = Fixture::new();
    let id = pending(&mut f);
    restore_at(&f.data, &f.vault, &mut f.lib, &id, |lib| {
        Fixture::saved(&f.data, lib)
    })
    .unwrap();
    retry_cleanup_at(&f.data, &f.vault, &f.lib, &id).unwrap();
    retry_cleanup_at(&f.data, &f.vault, &f.lib, &id).unwrap();
    assert_eq!(
        fs::read(f.vault.join("shared.png")).unwrap(),
        b"candidate bytes"
    );
    assert!(payload(&f.data, &id).unwrap().is_file());
    assert_eq!(list_at(&f.data, &f.vault).unwrap()[0].status, "restored");
}

#[cfg(windows)]
#[test]
fn candidate_trash_expired_retry_preserves_isolated_file() {
    let mut f = Fixture::new();
    let id = pending(&mut f);
    let (mut intent, _) = load(&f.data, &f.vault, &id).unwrap();
    intent.retry_until = 0;
    write_json(
        &directory(&f.data, &id).unwrap().join("intent.json"),
        &intent,
        false,
    )
    .unwrap();
    assert!(retry_cleanup_at(&f.data, &f.vault, &f.lib, &id)
        .unwrap_err()
        .contains("过期"));
    assert!(quarantine(&intent).is_file());
}
