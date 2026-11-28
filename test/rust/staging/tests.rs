use super::*;
#[test]
fn default_work_root_uses_system_temp_instead_of_b_drive() {
    let previous = std::env::var_os("APMM_WORK_DIR");
    std::env::remove_var("APMM_WORK_DIR");
    let actual = work_root();
    if let Some(path) = previous {
        std::env::set_var("APMM_WORK_DIR", path);
    }
    assert_eq!(actual, std::env::temp_dir().join("apmm-next-work"));
}

#[test]
fn commits_new_file_without_overwriting_existing_destination() {
    let root = create("copy-test").unwrap();
    let source = root.join("source");
    let target = root.join("target");
    fs::write(&source, b"verified payload").unwrap();
    copy_new(&source, &target).unwrap();
    assert_eq!(fs::read(&source).unwrap(), fs::read(&target).unwrap());
    fs::write(&source, b"other").unwrap();
    assert!(copy_new(&source, &target).is_err());
    assert_eq!(fs::read(&target).unwrap(), b"verified payload");
    remove(root).unwrap();
}
