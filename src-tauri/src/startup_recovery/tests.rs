//! 隔离子进程验证加载和写入防护，不修改真实程序数据或游戏目录。
use crate::*;

#[test]
fn protected_index_child() {
    let Ok(mode)=std::env::var("APMM_RECOVERY_PROTECTION_CHILD") else{return;};
    let path=library_path();
    let raw=if mode=="future" {br#"{"version":999,"settings":{},"heroes":{},"monsters":{},"futurePayload":"must remain"}"#.to_vec()}else{b"{corrupt index bytes".to_vec()};
    fs::write(&path,&raw).unwrap();
    let lib=load_library();
    assert!(save_library(&lib).is_err(),"未来或损坏索引必须拒绝fallback库写回");
    assert_eq!(fs::read(&path).unwrap(),raw,"原始索引必须原位保留");
}

#[test]
fn future_and_corrupt_indexes_are_never_replaced_by_default_fallback() {
    let mut failures=Vec::new();
    for mode in ["future","corrupt"] {
        let root=PathBuf::from("B:/APMM-next-work/reference-lessons-20261122/startup-recovery/fixtures").join(uuid::Uuid::new_v4().to_string());
        fs::create_dir_all(&root).unwrap();
        let mut command=std::process::Command::new(std::env::current_exe().unwrap());
        command.args(["--exact","startup_recovery::tests::protected_index_child","--nocapture"]).env("APMM_RECOVERY_PROTECTION_CHILD",mode).env("ASTRAL_DEV_DATA_DIR",&root).env("TEMP","B:/APMM-next-work/temp").env("TMP","B:/APMM-next-work/temp");
        #[cfg(windows)]
        {use std::os::windows::process::CommandExt;command.creation_flags(0x08000000);}
        let output=command.output().unwrap();
        fs::write(root.join("child.log"),&output.stderr).unwrap();
        if !output.status.success() {failures.push(format!("{mode}: {}",String::from_utf8_lossy(&output.stderr)));}
    }
    assert!(failures.is_empty(),"{}",failures.join("\n"));
}
