//! 修改记录：a190141074 于 2026-12-13 增加多副本登记与安装目录格式的回归测试。
use super::*;
#[test]
fn each_copy_keeps_its_own_installation_identity() {
    let root = crate::staging::create("installation-test").unwrap();
    let installed = root.join("installed");
    let portable = root.join("portable");
    std::fs::create_dir_all(&installed).unwrap();
    std::fs::create_dir_all(&portable).unwrap();
    std::fs::write(
        installed.join("installation.json"),
        br#"{"schema":1,"kind":"msi"}"#,
    )
    .unwrap();
    assert_eq!(kind_at(&installed), "msi");
    assert_eq!(kind_at(&portable), "portable");
    assert_eq!(data_for(&installed), installed_data());
    assert_eq!(data_for(&portable), portable.join("data"));
    crate::staging::remove(root).unwrap();
}

#[cfg(windows)]
#[test]
fn a_valid_primary_survives_older_and_equal_test_copies() {
    let root = crate::staging::create("primary-install").unwrap();
    std::fs::write(root.join("astral-mod-manager.exe"), b"test").unwrap();
    std::fs::write(
        root.join("installation.json"),
        br#"{"schema":1,"kind":"portable"}"#,
    )
    .unwrap();
    let version = semver::Version::new(0, 4, 10);
    assert!(keep_primary(&root, "0.4.11", &version));
    assert!(keep_primary(&root, "0.4.10", &version));
    assert!(!keep_primary(&root, "0.4.9", &version));
    assert!(!keep_primary(&root, "0.4.10-beta.1", &version));
    assert!(!keep_primary(&root, "invalid", &version));
    let path = install_path(&root).unwrap();
    assert!(!path.starts_with(r"\\?\"));
    assert_eq!(
        Path::new(&path).canonicalize().unwrap(),
        root.canonicalize().unwrap()
    );
    crate::staging::remove(&root).unwrap();
    assert!(!keep_primary(&root, "1.0.0", &version));
}

#[cfg(windows)]
#[test]
fn legacy_or_incomplete_directories_cannot_claim_the_primary_location() {
    let root = crate::staging::create("invalid-install").unwrap();
    let marker = root.join("installation.json");
    std::fs::write(&marker, br#"{"schema":1,"kind":"msi"}"#).unwrap();
    assert_eq!(installation_kind(&root), None);
    std::fs::write(root.join("astral-mod-manager.exe"), b"test").unwrap();
    assert_eq!(installation_kind(&root), Some("msi"));
    for invalid in [
        r#"{"schema":2,"kind":"msi"}"#,
        r#"{"schema":1,"kind":"nsis"}"#,
        "{",
    ] {
        std::fs::write(&marker, invalid).unwrap();
        assert_eq!(installation_kind(&root), None);
    }
    std::fs::remove_file(marker).unwrap();
    assert_eq!(kind_at(&root), "portable");
    assert_eq!(installation_kind(&root), None);
    crate::staging::remove(root).unwrap();
}
