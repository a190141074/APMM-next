//! 仅测试编译的真实回收中断导出器，供本轮发行程序在同一B盘根启动恢复。
use super::*;

/// 没有显式环境时不执行；根和槽位固定在本轮独占副本，凭据只由真实 remove_at 生成。
#[test]
fn export_remove_for_release_startup() {
    let Ok(root) = std::env::var("APMM_TRASH_CHILD_APP") else {
        return;
    };
    let root = PathBuf::from(root).canonicalize().unwrap();
    let allowed = PathBuf::from("B:/APMM-next-work/reference-lessons-completion-20261127")
        .canonicalize()
        .unwrap();
    assert!(root.starts_with(&allowed) && root != allowed);
    assert!(root.join("astral-mod-manager.exe").is_file());
    let data = root.join("data");
    assert_eq!(
        crate::data_dir().canonicalize().unwrap(),
        data.canonicalize().unwrap()
    );
    let vault = data.join("vault");
    let mut lib = load_library();
    assert_eq!(lib.version, crate::library::CURRENT_SCHEMA);
    let slot = ResourceSlot {
        category: "heroes".into(),
        hero_id: "10007".into(),
        section_key: "hand_card".into(),
        canonical: "UT_HandCard_10007".into(),
    };
    let hash = std::env::var("APMM_TRASH_CHILD_HASH").expect("必须提供目标夹具摘要");
    assert_eq!(hash.len(), 64);
    assert!(hash.bytes().all(|byte| byte.is_ascii_hexdigit()));
    let phase = std::env::var("APMM_TRASH_CHILD_PHASE").unwrap();
    assert!(["before-library", "after-library"].contains(&phase.as_str()));
    assert_ne!(
        resource(&lib, &slot).unwrap().active_hash.as_deref(),
        Some(hash.as_str())
    );
    remove_at(
        &data,
        &vault,
        &mut lib,
        &slot,
        &hash,
        |updated, was_active| {
            assert!(!was_active, "原生导出器只移除未应用夹具，不写游戏");
            if phase == "after-library" {
                save_library(updated)?;
            }
            // 持久意图、隔离和真实库写入均已由生产入口完成，直接退出避免父测试自动恢复。
            std::process::exit(93);
        },
    )
    .unwrap();
    panic!("回收中断导出器没有退出");
}
