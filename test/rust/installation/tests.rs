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
