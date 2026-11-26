use super::*;
#[test]
fn replaced_original_invalidates_cached_hash() {
    let root = crate::staging::create("original-test").unwrap();
    let path = root.join("image.png");
    fs::write(&path, b"one").unwrap();
    let hash = sha256_file(&path).unwrap();
    assert!(valid_local(&path, &hash));
    fs::write(&path, b"changed").unwrap();
    assert!(!valid_local(&path, &hash));
    crate::staging::remove(root).unwrap();
}
