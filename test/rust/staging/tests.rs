use super::*;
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
