use super::*;
#[test]
fn licenses_and_legacy_paths_use_an_exact_allowlist() {
    let root = crate::staging::create("license-test").unwrap();
    for name in ["licenses/THIRD_PARTY_NOTICES.md", "THIRD_PARTY_NOTICES.md"] {
        let path = root.join(name);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, b"notices").unwrap();
        let f = FileRecord {
            path: name.into(),
            bytes: 7,
            sha256: hash(&path).unwrap(),
        };
        verify_file(&root, &f).unwrap();
    }
    for path in [
        "licenses/other.md",
        "licenses/../data/library.json",
        "licenses\\THIRD_PARTY_NOTICES.md",
        "data/library.json",
    ] {
        assert!(check_path(&root, path).is_err());
    }
    crate::staging::remove(root).unwrap();
}
#[test]
fn interrupted_batch_restores_old_version_and_user_data() {
    let root = crate::staging::create("update-test").unwrap();
    let source = root.join("source");
    let destination = root.join("app");
    fs::create_dir_all(&source).unwrap();
    fs::create_dir_all(destination.join("data")).unwrap();
    fs::write(destination.join("data/user.json"), b"user-data").unwrap();
    fs::write(destination.join("astral-mod-manager.exe"), b"old").unwrap();
    fs::write(source.join("astral-mod-manager.exe"), b"new").unwrap();
    let record = FileRecord {
        path: "astral-mod-manager.exe".into(),
        bytes: 3,
        sha256: hash(&source.join("astral-mod-manager.exe")).unwrap(),
    };
    fs::create_dir_all(source.join("licenses")).unwrap();
    fs::create_dir_all(destination.join("licenses")).unwrap();
    fs::write(source.join("licenses/THIRD_PARTY_NOTICES.md"), b"new").unwrap();
    fs::write(destination.join("licenses/THIRD_PARTY_NOTICES.md"), b"old").unwrap();
    let license = FileRecord {
        path: "licenses/THIRD_PARTY_NOTICES.md".into(),
        bytes: 3,
        sha256: hash(&source.join("licenses/THIRD_PARTY_NOTICES.md")).unwrap(),
    };
    let mut job = Job {
        schema: 1,
        id: "test".into(),
        source,
        destination: destination.clone(),
        backup: root.join("backup"),
        pid: 0,
        version: "1.0.0".into(),
        files: vec![record, license],
        existed: vec![],
        status: "new".into(),
        message: String::new(),
        kind: "portable".into(),
        data_directory: None,
        installer: None,
    };
    let path = root.join("job.json");
    backup(&path, &mut job).unwrap();
    apply(&path, &mut job).unwrap();
    rollback(&path, &mut job, "模拟重启失败").unwrap();
    assert_eq!(
        fs::read(destination.join("astral-mod-manager.exe")).unwrap(),
        b"old"
    );
    assert_eq!(
        fs::read(destination.join("data/user.json")).unwrap(),
        b"user-data"
    );
    assert_eq!(
        fs::read(destination.join("licenses/THIRD_PARTY_NOTICES.md")).unwrap(),
        b"old"
    );
    crate::staging::remove(root).unwrap();
}
