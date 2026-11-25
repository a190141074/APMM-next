use super::*;

fn info(author: &str, note: &str) -> CandidateInfo {
    let mut result = CandidateInfo::default();
    result.provenance.author = author.into();
    result.note = note.into();
    result
}

#[test]
fn candidate_info_merge_keeps_nonconflicting_remote_fields() {
    let base = info("old", "old note");
    let mut current = base.clone();
    current.provenance.artist = "imported artist".into();
    let proposed = info("edited", "old note");
    let result = merge_info(&base, &current, &proposed);
    assert!(result.saved);
    assert_eq!(result.info.provenance.author, "edited");
    assert_eq!(result.info.provenance.artist, "imported artist");
    assert!(result.conflicts.is_empty());
}

#[test]
fn candidate_info_merge_rejects_simultaneous_different_edits_without_partial_write() {
    let base = info("old", "old note");
    let current = info("remote", "remote note");
    let proposed = info("mine", "mine note");
    let result = merge_info(&base, &current, &proposed);
    assert!(!result.saved);
    assert_eq!(result.info, current);
    assert_eq!(result.proposed, proposed);
    assert_eq!(result.conflicts.len(), 2);
}

#[test]
fn candidate_info_merge_treats_deletion_and_url_array_as_atomic_fields() {
    let mut base = info("old", "old note");
    base.provenance.author_urls = vec!["https://example.test/a".into()];
    let mut current = base.clone();
    current.provenance.author_urls.push("https://example.test/b".into());
    let mut proposed = base.clone();
    proposed.provenance.author_urls.clear();
    proposed.note.clear();
    let result = merge_info(&base, &current, &proposed);
    assert!(!result.saved);
    assert_eq!(result.conflicts.len(), 1);
    assert!(result.proposed.provenance.author_urls.is_empty());
    assert!(result.proposed.note.is_empty());
    assert_eq!(result.info.note, "old note");
}

#[test]
fn candidate_info_merge_allows_equal_edits_and_rechecks_after_manual_resolution() {
    let base = info("old", "note");
    let same = info("same", "note");
    assert!(merge_info(&base, &same, &same).saved);
    let newer = info("newer", "note");
    assert!(!merge_info(&same, &newer, &info("my chosen value", "note")).saved);
}
