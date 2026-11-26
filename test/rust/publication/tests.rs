use super::*;
fn part(id: &str, parent: &str) -> PublicationPart {
    PublicationPart {
        id: id.into(),
        title: id.into(),
        parent_id: parent.into(),
        ..Default::default()
    }
}
#[test]
fn publication_parts_validate_tree_and_membership() {
    let valid = vec![part("base", ""), part("portrait", "base")];
    assert!(validate_parts(&valid).is_ok());
    assert!(validate_part_id("portrait", &valid).is_ok());
    assert!(validate_part_id("", &valid).is_ok());
    assert!(validate_part_id("missing", &valid).is_err());
    assert!(validate_parts(&[part("a", "b"), part("b", "a")]).is_err());
    assert!(validate_parts(&[part("a", "missing")]).is_err());
    assert!(validate_parts(&[part("a", ""), part("a", "")]).is_err());
    assert!(validate_parts(&[part("../escape", "")]).is_err());
}
#[test]
fn publication_is_compatible_with_empty_legacy_metadata_and_bounded_utf8() {
    let mut info: PublicationInfo = serde_json::from_str("{}").unwrap();
    assert!(validate_info(&info).is_ok());
    info.readme = "说".repeat(MAX_README_BYTES / 3 + 1);
    assert!(validate_info(&info).is_err());
}
