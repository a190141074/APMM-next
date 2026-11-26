//! 隔离子进程验证加载和写入防护，不修改真实程序数据或游戏目录。
use crate::*;

fn fixture() -> PathBuf {
    let work = std::env::var_os("APMM_WORK_DIR").expect("测试必须设置 B 盘工作目录");
    let root = PathBuf::from(work)
        .join("startup")
        .join(uuid::Uuid::new_v4().to_string());
    fs::create_dir_all(&root).unwrap();
    root
}

#[test]
fn startup_index_inspection_blocks_future_and_corrupt_without_touching_original() {
    for raw in [r#"{"version":999,"futurePayload":"keep"}"#, "{broken"] {
        let data = fixture();
        let path = data.join("library.json");
        fs::write(&path, raw).unwrap();
        fs::write(data.join("library.json.bak"), "{}").unwrap();
        let state = super::inspect_at(&data);
        assert!(!state.ready, "未来和损坏索引不能放行正常业务");
        assert!(!state.issues.is_empty());
        assert_eq!(fs::read_to_string(path).unwrap(), raw);
    }
}

#[test]
fn startup_index_inspection_accepts_supported_legacy_schemas() {
    for raw in ["{}", r#"{"version":0}"#, r#"{"version":1}"#] {
        let data = fixture();
        fs::write(data.join("library.json"), raw).unwrap();
        assert!(super::inspect_at(&data).ready);
    }
}

#[test]
fn blocked_process_retry_requires_restart_even_after_index_is_repaired() {
    let data = fixture();
    fs::write(data.join("library.json"), "{broken").unwrap();
    let runtime = super::StartupRecoveryRuntime::new(super::inspect_at(&data));
    fs::write(data.join("library.json"), "{}").unwrap();
    let state = runtime.retry_at(&data);
    assert!(!state.ready);
    assert_eq!(state.index_state, "restart-required");
    assert!(!runtime.allowed("workspace_snapshot"));
    assert!(runtime.allowed("startup_recovery_status"));
}

#[test]
fn startup_index_is_checked_before_any_recovery_or_library_loading() {
    for raw in [r#"{"version":999}"#, "{broken"] {
        let data = fixture();
        fs::write(data.join("library.json"), raw).unwrap();
        let called = std::cell::Cell::new(false);
        let state = super::inspect_before(&data, || {
            called.set(true);
            Ok(())
        });
        assert!(!state.ready);
        assert!(!called.get(), "恢复、迁移及库加载必须位于预检之后");
        assert_eq!(fs::read_to_string(data.join("library.json")).unwrap(), raw);
    }
}

#[test]
fn startup_rechecks_index_after_initialization_and_freezes_recovery_errors() {
    let data = fixture();
    fs::write(data.join("library.json"), "{}").unwrap();
    let state = super::inspect_before(&data, || Err("恢复材料冲突，已保留".into()));
    assert!(!state.ready);
    assert_eq!(state.index_state, "recovery-required");
    assert_eq!(state.issues, ["恢复材料冲突，已保留"]);
    let state = super::inspect_before(&data, || {
        fs::write(data.join("library.json"), "{broken").unwrap();
        Ok(())
    });
    assert!(!state.ready, "初始化后的损坏索引也不能放行");
}

#[test]
fn recovery_gate_only_allows_dedicated_recovery_and_native_shell_commands() {
    for command in [
        "settings_set",
        "workspace_snapshot",
        "scan_modimg",
        "task_resume",
        "update_apply",
    ] {
        assert!(
            !super::allowed_for(false, command),
            "故障时必须阻断 {command}"
        );
    }
    for command in [
        "startup_recovery_status",
        "startup_recovery_retry",
        "startup_recovery_preflight",
        "startup_recovery_reveal",
        "plugin:dialog|open",
        "plugin:window|close",
    ] {
        assert!(super::allowed_for(false, command));
    }
    assert!(super::allowed_for(true, "settings_set"));
}

#[test]
fn protected_index_child() {
    let Ok(mode) = std::env::var("APMM_RECOVERY_PROTECTION_CHILD") else {
        return;
    };
    let path = library_path();
    let old_relative = "heroes/temporarylegacy/temporary/legacy.png";
    let old_payload = data_dir().join("vault").join(old_relative);
    let migrated_payload = data_dir().join("vault/temporary/temporarylegacy/temporary/legacy.png");
    fs::create_dir_all(old_payload.parent().unwrap()).unwrap();
    fs::write(&old_payload, b"legacy temporary payload").unwrap();
    let mut backup = Library {
        version: crate::library::CURRENT_SCHEMA,
        ..Library::default()
    };
    get_resource(
        &mut backup,
        "temporary",
        "temporary:legacy",
        "temporary",
        "legacy",
    )
    .files
    .push(FileEntry {
        hash: sha256_file(&old_payload).unwrap(),
        ext: ".png".into(),
        source_name: "legacy.png".into(),
        rel_path: old_relative.into(),
        ..FileEntry::default()
    });
    let backup_bytes = serde_json::to_vec(&backup).unwrap();
    fs::write(path.with_extension("json.bak"), &backup_bytes).unwrap();
    let raw = if mode == "future" {
        br#"{"version":999,"settings":{},"heroes":{},"monsters":{},"futurePayload":"must remain"}"#
            .to_vec()
    } else {
        b"{corrupt index bytes".to_vec()
    };
    fs::write(&path, &raw).unwrap();
    let lib = load_library();
    assert!(
        old_payload.is_file(),
        "未来或损坏主索引的fallback读取不得搬动原temporary载荷"
    );
    assert_eq!(fs::read(&old_payload).unwrap(), b"legacy temporary payload");
    assert!(
        !migrated_payload.exists(),
        "fallback读取不得创建迁移后的载荷"
    );
    assert_eq!(
        fs::read(path.with_extension("json.bak")).unwrap(),
        backup_bytes,
        "有效备份必须保持原文"
    );
    assert_eq!(
        lib.heroes["temporary:legacy"].sections["temporary"].resources["legacy"].files[0].rel_path,
        old_relative
    );
    assert!(
        save_library(&lib).is_err(),
        "未来或损坏索引必须拒绝fallback库写回"
    );
    assert_eq!(fs::read(&path).unwrap(), raw, "原始索引必须原位保留");
}

#[test]
fn future_and_corrupt_indexes_are_never_replaced_by_default_fallback() {
    let work_dir = std::env::var_os("APMM_WORK_DIR")
        .filter(|value| !value.is_empty())
        .expect("startup_recovery 测试必须设置非空 APMM_WORK_DIR");
    let mut failures = Vec::new();
    for mode in ["future", "corrupt"] {
        let root = PathBuf::from(&work_dir)
            .join("test/rust/startup_recovery")
            .join(uuid::Uuid::new_v4().to_string());
        fs::create_dir_all(&root).unwrap();
        let temp = root.join("temp");
        fs::create_dir_all(&temp).unwrap();
        let mut command = std::process::Command::new(std::env::current_exe().unwrap());
        command
            .args([
                "--exact",
                "startup_recovery::tests::protected_index_child",
                "--nocapture",
            ])
            .env("APMM_RECOVERY_PROTECTION_CHILD", mode)
            .env("ASTRAL_DEV_DATA_DIR", &root)
            .env("TEMP", &temp)
            .env("TMP", &temp);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000);
        }
        let output = command.output().unwrap();
        fs::write(root.join("child.log"), &output.stderr).unwrap();
        if !output.status.success() {
            failures.push(format!(
                "{mode}: {}",
                String::from_utf8_lossy(&output.stderr)
            ));
        }
    }
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}

#[test]
fn protected_active_batch_child() {
    let Ok(mode) = std::env::var("APMM_ACTIVE_BATCH_PROTECTION_CHILD") else {
        return;
    };
    let data = data_dir();
    fs::create_dir_all(&data).unwrap();
    let path = data.join("library.json");
    fs::write(&path, serde_json::to_vec(&Library::default()).unwrap()).unwrap();
    // 模拟正常进程已读入库后，外部程序才把索引换成当前版本不能写回的格式。
    let cached = load_library();
    let raw = if mode == "future" {
        br#"{"version":999,"futurePayload":"must remain"}"#.to_vec()
    } else {
        b"{corrupt active-batch index".to_vec()
    };
    fs::write(&path, &raw).unwrap();
    let game = data.parent().unwrap().join("game");
    fs::create_dir_all(&game).unwrap();
    fs::write(game.join("cursor_up.png"), b"original game payload").unwrap();
    let result =
        crate::resource_transaction::apply_batch(&game, &[("cursor_up".into(), None)], || {
            save_library(&cached)
        });
    assert!(
        result.is_err(),
        "活动资源事务也必须拒绝未来或损坏索引，实际结果：{result:?}"
    );
    assert_eq!(fs::read(&path).unwrap(), raw, "原始索引必须原位保留");
    assert_eq!(
        fs::read(game.join("cursor_up.png")).unwrap(),
        b"original game payload",
        "库拒绝写入时必须回滚游戏文件"
    );
}

#[test]
fn resource_batch_never_overwrites_future_or_corrupt_index() {
    let mut failures = Vec::new();
    for mode in ["future", "corrupt"] {
        let root = fixture();
        let data = root.join("data");
        let temp = root.join("temp");
        fs::create_dir_all(&temp).unwrap();
        let mut command = std::process::Command::new(std::env::current_exe().unwrap());
        command
            .args([
                "--exact",
                "startup_recovery::tests::protected_active_batch_child",
                "--nocapture",
            ])
            .env("APMM_ACTIVE_BATCH_PROTECTION_CHILD", mode)
            .env("ASTRAL_DEV_DATA_DIR", &data)
            .env("TEMP", &temp)
            .env("TMP", &temp);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            command.creation_flags(0x08000000);
        }
        let output = command.output().unwrap();
        fs::write(root.join("active-batch-child.log"), &output.stderr).unwrap();
        if !output.status.success() {
            failures.push(format!(
                "{mode}: {}",
                String::from_utf8_lossy(&output.stderr)
            ));
        }
    }
    assert!(failures.is_empty(), "{}", failures.join("\n"));
}
