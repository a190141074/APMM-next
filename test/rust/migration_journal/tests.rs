use super::*;
#[test]
fn restart_restores_old_library_and_removes_only_committed_new_files() {
    let root = crate::staging::create("migration-crash-test").unwrap();
    let dest = root.join("app-data");
    let stage = crate::staging::create("migration-crash-stage").unwrap();
    let backup = crate::staging::create("migration-crash-backup").unwrap();
    ensure_dir(&dest).unwrap();
    ensure_dir(&stage.join("new")).unwrap();
    fs::write(dest.join("library.json"), b"old").unwrap();
    fs::write(stage.join("new/library.json"), b"new").unwrap();
    fs::write(stage.join("new/new.png"), b"png").unwrap();
    let mut j = Journal::begin(&dest, &stage, &backup).unwrap();
    j.copy(Path::new("new.png")).unwrap();
    j.copy(Path::new("library.json")).unwrap();
    drop(j);
    assert!(recover(&dest).unwrap());
    assert_eq!(fs::read(dest.join("library.json")).unwrap(), b"old");
    assert!(!dest.join("new.png").exists());
    assert!(!recover(&dest).unwrap());
    for p in [stage, backup, root] {
        crate::staging::remove(p).unwrap();
    }
}
