//! 使用 APMM_WORK_DIR 下独占夹具验证真实 rename、恢复冲突及硬退出，不访问已安装应用或实际游戏。
use super::*;

struct Fixture {
    root: PathBuf,
    data: PathBuf,
    game: PathBuf,
    source: PathBuf,
}
impl Fixture {
    fn create() -> Self {
        let work_dir = std::env::var_os("APMM_WORK_DIR")
            .filter(|value| !value.is_empty())
            .expect("resource_journal 测试必须设置非空 APMM_WORK_DIR");
        let root = PathBuf::from(work_dir)
            .join("test/rust/resource_journal")
            .join(uuid::Uuid::new_v4().to_string());
        let data = root.join("data");
        let game = root.join("modimg");
        let source = root.join("source.png");
        fs::create_dir_all(&data).unwrap();
        fs::create_dir(&game).unwrap();
        fs::write(data.join("library.json"), b"old library").unwrap();
        fs::write(game.join("cursor_up.png"), b"old up").unwrap();
        fs::write(game.join("cursor_up.webp.disabled"), b"old alternate").unwrap();
        fs::write(game.join("cursor_down.png.disabled"), b"old down").unwrap();
        fs::write(&source, b"new payload").unwrap();
        Self {
            root,
            data,
            game,
            source,
        }
    }
    fn from_root(root: PathBuf) -> Self {
        Self {
            data: root.join("data"),
            game: root.join("modimg"),
            source: root.join("source.png"),
            root,
        }
    }
    fn items(&self) -> Vec<(String, Option<PathBuf>)> {
        vec![
            ("cursor_up".into(), Some(self.source.clone())),
            ("cursor_down".into(), None),
        ]
    }
    fn begin(&self) -> Journal {
        Journal::begin(&self.data, &self.game, &self.items()).unwrap()
    }
    fn assert_before(&self) {
        assert_eq!(
            fs::read(self.game.join("cursor_up.png")).unwrap(),
            b"old up"
        );
        assert_eq!(
            fs::read(self.game.join("cursor_up.webp.disabled")).unwrap(),
            b"old alternate"
        );
        assert_eq!(
            fs::read(self.game.join("cursor_down.png.disabled")).unwrap(),
            b"old down"
        );
        assert_eq!(
            fs::read(self.data.join("library.json")).unwrap(),
            b"old library"
        );
    }
    fn assert_after(&self) {
        assert_eq!(
            fs::read(self.game.join("cursor_up.png")).unwrap(),
            b"new payload"
        );
        assert!(!self.game.join("cursor_up.webp.disabled").exists());
        assert!(!self.game.join("cursor_down.png.disabled").exists());
        assert_eq!(
            fs::read(self.data.join("library.json")).unwrap(),
            b"new library"
        );
    }
    fn commit(&self) -> Result<(), String> {
        let target = self.data.join("library.json");
        let temp = target.with_extension("json.part");
        let backup = target.with_extension("json.bak");
        fs::write(&temp, b"new library").map_err(|e| e.to_string())?;
        sync(&temp)?;
        crate::resource_transaction::prepare_library_publish(&temp, &target)?;
        checkpoint("before-library-backup")?;
        fs::rename(&target, &backup).map_err(|e| e.to_string())?;
        checkpoint("library-window")?;
        fs::rename(&temp, &target).map_err(|e| e.to_string())?;
        checkpoint("library-renamed")?;
        crate::resource_transaction::library_published()?;
        fs::remove_file(backup).map_err(|e| e.to_string())
    }
}

#[test]
fn prepared_and_applied_without_library_commit_roll_back_all_old_extensions_and_purge() {
    for publish in [false, true] {
        let f = Fixture::create();
        let j = f.begin();
        if publish {
            j.publish().unwrap();
        }
        // 恢复只使用已持久的游戏备份，源文件在重启前改变不会被前滚使用。
        fs::write(&f.source, b"external source edit").unwrap();
        assert_eq!(recover(&f.data).unwrap(), 1);
        f.assert_before();
        assert_eq!(recover(&f.data).unwrap(), 0);
    }
}

#[test]
fn precise_receipt_handles_commit_rename_without_marker_and_library_backup_window() {
    for committed in [false, true] {
        let f = Fixture::create();
        let j = f.begin();
        j.publish().unwrap();
        let target = f.data.join("library.json");
        let temp = target.with_extension("json.part");
        fs::write(&temp, b"new library").unwrap();
        sync(&temp).unwrap();
        prepare_library(j.directory(), &temp, &target).unwrap();
        fs::rename(&target, target.with_extension("json.bak")).unwrap();
        if committed {
            fs::rename(&temp, &target).unwrap();
        }
        assert_eq!(recover(&f.data).unwrap(), 1);
        if committed {
            f.assert_after();
        } else {
            f.assert_before();
        }
        assert_eq!(recover(&f.data).unwrap(), 0);
    }
}

#[test]
fn external_content_same_bytes_replacement_and_extra_slot_file_block_the_whole_group() {
    for mode in 0..3 {
        let f = Fixture::create();
        let j = f.begin();
        j.publish().unwrap();
        let target = f.game.join("cursor_up.png");
        if mode == 0 {
            fs::write(&target, b"external change").unwrap();
        }
        if mode == 1 {
            let other = f.root.join("external");
            fs::write(&other, b"new payload").unwrap();
            fs::remove_file(&target).unwrap();
            fs::rename(other, &target).unwrap();
        }
        if mode == 2 {
            fs::write(f.game.join("cursor_down.webp"), b"external").unwrap();
        }
        let before = fs::read(&target).unwrap();
        assert!(recover(&f.data).is_err());
        assert!(j.directory().exists());
        assert_eq!(fs::read(&target).unwrap(), before);
        assert!(Journal::begin(&f.data, &f.game, &f.items()).is_err());
    }
}

#[test]
fn missing_backup_bad_record_and_replaced_roots_are_preserved() {
    for mode in 0..4 {
        let f = Fixture::create();
        let j = f.begin();
        j.publish().unwrap();
        match mode {
            0 => fs::remove_file(j.directory().join("backup-0")).unwrap(),
            1 => fs::write(j.directory().join("plan.json"), b"broken").unwrap(),
            2 => {
                fs::rename(&f.game, f.root.join("previous-game")).unwrap();
                fs::create_dir(&f.game).unwrap();
            }
            _ => {
                fs::remove_file(stage(&j.plan).join("old-0")).unwrap();
            }
        }
        assert!(recover(&f.data).is_err());
        assert!(j.directory().exists());
        assert!(Journal::begin(&f.data, &f.game, &f.items()).is_err());
    }
}

#[test]
fn target_links_are_rejected_without_touching_the_link_destination() {
    let f = Fixture::create();
    let j = f.begin();
    j.publish().unwrap();
    let target = f.game.join("cursor_up.png");
    fs::remove_file(&target).unwrap();
    #[cfg(windows)]
    let linked = std::os::windows::fs::symlink_file(&f.source, &target);
    #[cfg(unix)]
    let linked = std::os::unix::fs::symlink(&f.source, &target);
    if let Err(error) = linked {
        panic!("测试环境无法创建链接，不能记为通过：{error}");
    }
    assert!(recover(&f.data).is_err());
    assert_eq!(fs::read(&f.source).unwrap(), b"new payload");
}

#[test]
fn callback_without_storage_hook_keeps_legacy_success_and_error_behavior() {
    let f = Fixture::create();
    crate::resource_transaction::apply_at(&f.data, &f.game, &f.items(), || Ok(())).unwrap();
    assert_eq!(
        fs::read(f.game.join("cursor_up.png")).unwrap(),
        b"new payload"
    );
    assert_eq!(recover(&f.data).unwrap(), 0);
    let f = Fixture::create();
    assert!(
        crate::resource_transaction::apply_at(&f.data, &f.game, &f.items(), || Err(
            "commit failed".into()
        ))
        .is_err()
    );
    f.assert_before();
}

#[test]
fn every_durable_phase_failure_recovers_and_cleanup_can_be_retried() {
    for phase in [
        "intent",
        "staged",
        "before-old-0",
        "after-old-0",
        "after-old-1",
        "after-slot-0",
        "after-slot-1",
        "before-commit",
        "library-prepared",
        "library-window",
        "library-renamed",
        "after-commit",
        "before-commit-marker",
        "committed",
        "before-cleanup",
    ] {
        let f = Fixture::create();
        TEST_FAILURE.with(|p| *p.borrow_mut() = Some(phase.into()));
        let result =
            crate::resource_transaction::apply_at(&f.data, &f.game, &f.items(), || f.commit());
        TEST_FAILURE.with(|p| *p.borrow_mut() = None);
        let committed = [
            "library-renamed",
            "after-commit",
            "before-commit-marker",
            "committed",
            "before-cleanup",
        ]
        .contains(&phase);
        assert_eq!(result.is_ok(), committed, "{phase}: {result:?}");
        recover(&f.data).unwrap();
        if committed {
            f.assert_after();
        } else {
            f.assert_before();
        }
        assert_eq!(recover(&f.data).unwrap(), 0);
    }
}

#[test]
fn hard_exit_child() {
    let Ok(root) = std::env::var("APMM_RESOURCE_CHILD_ROOT") else {
        return;
    };
    let f = Fixture::from_root(PathBuf::from(root));
    crate::resource_transaction::apply_at(&f.data, &f.game, &f.items(), || f.commit()).unwrap();
    panic!("硬退出检查点没有触发");
}

#[test]
fn subprocess_hard_exit_recovers_each_publication_and_library_window() {
    for phase in [
        "intent",
        "staged",
        "before-old-0",
        "after-old-0",
        "after-old-1",
        "after-slot-0",
        "after-slot-1",
        "before-commit",
        "library-prepared",
        "before-library-backup",
        "library-window",
        "library-renamed",
        "before-commit-marker",
        "after-commit",
        "committed",
        "before-cleanup",
    ] {
        let f = Fixture::create();
        let temp = f.root.join("temp");
        fs::create_dir_all(&temp).unwrap();
        let mut command = std::process::Command::new(std::env::current_exe().unwrap());
        command.args([
            "--exact",
            "resource_journal::tests::hard_exit_child",
            "--nocapture",
        ]);
        command
            .env("APMM_RESOURCE_CHILD_ROOT", &f.root)
            .env("APMM_RESOURCE_HARD_EXIT", phase);
        command.env("TEMP", &temp).env("TMP", &temp);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000);
        }
        let output = command.output().unwrap();
        assert_eq!(
            output.status.code(),
            Some(91),
            "{phase}: {}",
            String::from_utf8_lossy(&output.stderr)
        );
        fs::write(f.root.join("hard-exit-phase.txt"), phase).unwrap();
        assert_eq!(recover(&f.data).unwrap(), 1, "{phase}");
        if [
            "library-renamed",
            "before-commit-marker",
            "after-commit",
            "committed",
            "before-cleanup",
        ]
        .contains(&phase)
        {
            f.assert_after();
        } else {
            f.assert_before();
        }
        assert_eq!(recover(&f.data).unwrap(), 0, "{phase}");
    }
}

#[test]
fn actual_storage_commit_child() {
    let Ok(root) = std::env::var("APMM_RESOURCE_STORAGE_CHILD") else {
        return;
    };
    let f = Fixture::from_root(PathBuf::from(root));
    let mut updated = supported_storage_library();
    updated.settings.asset_root = "storage-commit-after".into();
    crate::resource_transaction::apply_batch(&f.game, &f.items(), || save_library(&updated))
        .unwrap();
    panic!("真实库硬退出检查点没有触发");
}

/// 真实存储写入使用当前支持的库格式；纯 journal 用例仍保留原有字节夹具。
fn supported_storage_library() -> Library {
    let mut library = Library {
        version: crate::library::CURRENT_SCHEMA,
        ..Library::default()
    };
    library.settings.asset_root = "storage-commit-before".into();
    library
}

#[test]
fn actual_storage_writer_receipt_survives_pre_and_post_commit_hard_exit() {
    for phase in ["library-prepared", "before-commit-marker", "after-commit"] {
        let f = Fixture::create();
        let before = serde_json::to_vec(&supported_storage_library()).unwrap();
        fs::write(f.data.join("library.json"), &before).unwrap();
        let temp = f.root.join("temp");
        fs::create_dir_all(&temp).unwrap();
        let mut command = std::process::Command::new(std::env::current_exe().unwrap());
        command.args([
            "--exact",
            "resource_journal::tests::actual_storage_commit_child",
            "--nocapture",
        ]);
        command
            .env("APMM_RESOURCE_STORAGE_CHILD", &f.root)
            .env("APMM_RESOURCE_HARD_EXIT", phase)
            .env("ASTRAL_DEV_DATA_DIR", &f.data);
        command.env("TEMP", &temp).env("TMP", &temp);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000);
        }
        let output = command.output().unwrap();
        assert_eq!(
            output.status.code(),
            Some(91),
            "{phase}: {}",
            String::from_utf8_lossy(&output.stderr)
        );
        recover(&f.data).unwrap();
        if phase == "library-prepared" {
            assert_eq!(fs::read(f.data.join("library.json")).unwrap(), before);
            assert_eq!(fs::read(f.game.join("cursor_up.png")).unwrap(), b"old up");
            assert_eq!(
                fs::read(f.game.join("cursor_up.webp.disabled")).unwrap(),
                b"old alternate"
            );
            assert_eq!(
                fs::read(f.game.join("cursor_down.png.disabled")).unwrap(),
                b"old down"
            );
        } else {
            let library: Library =
                serde_json::from_slice(&fs::read(f.data.join("library.json")).unwrap()).unwrap();
            assert_eq!(library.version, crate::library::CURRENT_SCHEMA);
            assert_eq!(library.settings.asset_root, "storage-commit-after");
            assert_eq!(
                fs::read(f.game.join("cursor_up.png")).unwrap(),
                b"new payload"
            );
        }
        assert_eq!(recover(&f.data).unwrap(), 0);
    }
}

#[test]
fn committed_cleanup_failure_reports_success_and_preserves_the_payload() {
    let f = Fixture::create();
    let result = crate::resource_transaction::apply_at(&f.data, &f.game, &f.items(), || {
        f.commit()?;
        fs::write(
            f.game.join("cursor_down.webp"),
            b"external post-commit edit",
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    });
    assert!(result.is_ok(), "已提交索引不能诱使调用方删除Vault");
    assert!(f.source.exists());
    assert!(recover(&f.data).is_err());
    assert!(f.data.join("resource-transactions/pending").is_dir());
}

#[test]
fn same_volume_publication_never_replaces_an_occupied_target() {
    let f = Fixture::create();
    let target = f.root.join("occupied");
    fs::write(&target, b"external target").unwrap();
    assert!(move_new(&f.source, &target).is_err());
    assert_eq!(fs::read(&target).unwrap(), b"external target");
    assert_eq!(fs::read(&f.source).unwrap(), b"new payload");
}
