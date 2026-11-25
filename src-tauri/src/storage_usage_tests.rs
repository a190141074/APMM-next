//! 固定存储类别的保护边界测试；夹具由外部指定工作盘，不修改真实库。
use super::*;
#[test]
fn storage_usage_protects_authoritative_and_recovery_material() {
    let rows = definitions(
        Path::new("B:/fixture/data"),
        Path::new("B:/fixture/staging"),
        &crate::Settings::default(),
    );
    for category in [
        StorageCategory::Vault,
        StorageCategory::Index,
        StorageCategory::Recovery,
        StorageCategory::ImportStaging,
        StorageCategory::Auxiliary,
        StorageCategory::Webview,
    ] {
        let row = rows.iter().find(|r| r.category == category).unwrap();
        assert!(row.protected);
        assert!(!row.rebuildable);
    }
    let recovery = &rows
        .iter()
        .find(|r| r.category == StorageCategory::Recovery)
        .unwrap()
        .roots;
    assert!(recovery.contains(&PathBuf::from("B:/fixture/data/resource-transactions")));
    assert!(recovery.contains(&PathBuf::from("B:/fixture/data/recycle-bin")));
}
#[test]
fn storage_usage_rejects_arbitrary_paths_as_categories() {
    assert!(selected_location("B:/fixture/vault").is_err());
    assert!(selected_location("../vault").is_err());
    assert!(selected_location("vault/../../").is_err());
}
#[test]
fn storage_usage_index_open_uses_a_fixed_category() {
    assert!(serde_json::from_str::<StorageCategory>("\"index\"").is_ok());
    assert!(serde_json::from_str::<StorageCategory>("\"other\"").is_err());
}
#[path = "storage_usage_scan_tests.rs"]
mod scan_tests;
