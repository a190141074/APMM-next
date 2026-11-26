use super::*;
#[test]
fn legacy_helper_is_replaced_only_by_verified_handover() {
    let root = crate::staging::create("bootstrap-test").unwrap();
    fs::write(root.join("astral-updater.exe"), b"old").unwrap();
    fs::write(root.join("astral-updater-next.exe"), b"new").unwrap();
    fs::create_dir_all(root.join("data")).unwrap();
    fs::write(root.join("data/user.txt"), b"user").unwrap();
    let mut helper = portable::FileRecord {
        path: "astral-updater.exe".into(),
        bytes: 3,
        sha256: portable::hash(&root.join("astral-updater-next.exe")).unwrap(),
    };
    let mut next = helper.clone();
    next.path = "astral-updater-next.exe".into();
    let mut manifest = portable::ReleaseManifest {
        schema: 1,
        version: "0.3.40".into(),
        data_schema: 1,
        files: vec![helper.clone(), next],
    };
    portable::write_json(&root.join("release-manifest.json"), &manifest).unwrap();
    assert!(finish(&root, "0.3.40").unwrap());
    assert!(!finish(&root, "0.3.40").unwrap());
    assert_eq!(fs::read(root.join("astral-updater.exe")).unwrap(), b"new");
    assert_eq!(fs::read(root.join("data/user.txt")).unwrap(), b"user");
    helper.sha256 = "bad".into();
    manifest.files[0] = helper;
    portable::write_json(&root.join("release-manifest.json"), &manifest).unwrap();
    assert!(finish(&root, "0.3.40").is_err());
    crate::staging::remove(root).unwrap();
}
