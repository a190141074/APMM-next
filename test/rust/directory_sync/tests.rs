use super::*;

#[test]
fn sync_lookup_keeps_same_hash_slots_and_observes_new_candidates() {
    let mut lib = Library::default();
    let mut slot = ResourceSlot {
        category: category_of("cursor"),
        hero_id: "cursor".into(),
        section_key: "cursor".into(),
        canonical: "cursor_up".into(),
    };
    for (name, note) in [
        ("cursor_up", "抬起独立信息"),
        ("cursor_down", "按下独立信息"),
    ] {
        slot.canonical = name.into();
        put_candidate(
            &mut lib,
            &slot,
            FileEntry {
                hash: "same-content".into(),
                info: CandidateInfo {
                    note: note.into(),
                    ..Default::default()
                },
                ..Default::default()
            },
        );
    }
    for name in ["cursor_up", "cursor_down"] {
        slot.canonical = name.into();
        let expected = candidates(&lib)
            .into_iter()
            .find(|(candidate, file, _)| candidate == &slot && file.hash == "same-content")
            .unwrap()
            .1;
        assert_eq!(
            matching_candidate(&lib, &slot, "same-content")
                .unwrap()
                .info,
            expected.info
        );
        assert!(matching_candidate(&lib, &slot, "not-present").is_none());
    }
    put_candidate(
        &mut lib,
        &slot,
        FileEntry {
            hash: "just-added".into(),
            ..Default::default()
        },
    );
    assert!(matching_candidate(&lib, &slot, "just-added").is_some());
    slot.category = "monsters".into();
    assert!(matching_candidate(&lib, &slot, "same-content").is_none());
}
