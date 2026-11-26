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
    current
        .provenance
        .author_urls
        .push("https://example.test/b".into());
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

#[test]
fn candidate_info_merge_keeps_publication_membership_atomic() {
    use crate::publication::{PublicationInfo, PublicationPart};
    let mut base = info("author", "local note");
    base.provenance.publication = Some(PublicationInfo {
        title: "作品".into(),
        parts: vec![PublicationPart {
            id: "skin".into(),
            title: "立绘".into(),
            ..Default::default()
        }],
        ..Default::default()
    });
    let mut remote = base.clone();
    remote.provenance.part_id = "skin".into();
    let mut proposed = base.clone();
    proposed
        .provenance
        .publication
        .as_mut()
        .unwrap()
        .parts
        .clear();
    proposed.provenance.artist = "artist".into();
    let result = merge_info(&base, &remote, &proposed);
    assert!(!result.saved);
    assert_eq!(result.conflicts.len(), 1);
    assert_eq!(result.conflicts[0].field, CandidateInfoField::Publication);
    assert_eq!(result.info, remote);
    assert!(result.proposed.provenance.part_id.is_empty());
    assert!(crate::publication::validate_provenance(&result.proposed.provenance).is_ok());
    assert_eq!(result.proposed.provenance.artist, "artist");
    assert_eq!(result.proposed.note, "local note");
}

#[test]
fn candidate_info_fill_empty_keeps_existing_publication_and_local_note() {
    use crate::publication::PublicationInfo;
    let mut current = info("local author", "my note");
    let mut incoming = info("package author", "");
    incoming.provenance.publication = Some(PublicationInfo {
        title: "包说明".into(),
        ..Default::default()
    });
    current.fill_empty(&incoming);
    assert_eq!(
        current.provenance.publication.as_ref().unwrap().title,
        "包说明"
    );
    incoming.provenance.publication.as_mut().unwrap().title = "另一作品".into();
    current.fill_empty(&incoming);
    assert_eq!(
        current.provenance.publication.as_ref().unwrap().title,
        "包说明"
    );
    assert_eq!(current.provenance.author, "local author");
    assert_eq!(current.note, "my note");
}
