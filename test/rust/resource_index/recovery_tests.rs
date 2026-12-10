//! 损坏指针恢复与历史发布顺序的独立回归，复用安装签名夹具。
//! Modified by OpenAI - 2026-12-11。
use super::*;

#[test]
fn corrupted_current_recovers_previous_after_restart_without_overwriting_the_pointer() {
    let root = root();
    let public = key().verifying_key().to_bytes();
    let cancel = AtomicBool::new(false);
    let (_, first, _) = activate_at(
        &root,
        verified("restart-1", 1, data_with("987")),
        &catalog::seed(),
        &public,
        &cancel,
    )
    .unwrap();
    let _ = activate_at(
        &root,
        verified("restart-2", 2, first.data.clone()),
        &first,
        &public,
        &cancel,
    )
    .unwrap();
    fs::write(root.join("current.json"), b"broken-pointer").unwrap();
    let (restored, warning) = crate::resource_index::state::initial_at(&root, &public);
    assert_eq!(restored.revision, "restart-1");
    assert!(warning.is_some());
    assert_eq!(
        fs::read(root.join("current.json")).unwrap(),
        b"broken-pointer"
    );
}

#[test]
fn recovered_index_can_be_updated_without_losing_the_last_valid_previous_version() {
    for broken in [
        b"broken-pointer".as_slice(),
        br#"{"id":"2-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}"#.as_slice(),
    ] {
        let root = root();
        let public = key().verifying_key().to_bytes();
        let cancel = AtomicBool::new(false);
        let (_, first, _) = activate_at(
            &root,
            verified("recover-a", 1, data_with("987")),
            &catalog::seed(),
            &public,
            &cancel,
        )
        .unwrap();
        let _ = activate_at(
            &root,
            verified("recover-b", 2, first.data.clone()),
            &first,
            &public,
            &cancel,
        )
        .unwrap();
        fs::write(root.join("current.json"), broken).unwrap();
        let (previous, _) = crate::resource_index::state::initial_at(&root, &public);
        assert_eq!(previous.revision, "recover-a");
        activate_at(
            &root,
            verified("recover-c", 3, first.data.clone()),
            &previous,
            &public,
            &cancel,
        )
        .unwrap();
        fs::write(root.join("current.json"), b"new-broken-pointer").unwrap();
        assert_eq!(
            crate::resource_index::state::initial_at(&root, &public)
                .0
                .revision,
            "recover-a"
        );
        assert!(fs::read_dir(root.join("damaged-pointers"))
            .unwrap()
            .next()
            .is_some());
    }
}

#[test]
fn recovered_index_rejects_historical_sequence_forks_and_downgrades() {
    for historical_sequence in [2, 3] {
        let root = root();
        let public = key().verifying_key().to_bytes();
        let cancel = AtomicBool::new(false);
        let (_, first, _) = activate_at(
            &root,
            verified("sequence-a", 1, data_with("987")),
            &catalog::seed(),
            &public,
            &cancel,
        )
        .unwrap();
        activate_at(
            &root,
            verified("sequence-b", historical_sequence, first.data.clone()),
            &first,
            &public,
            &cancel,
        )
        .unwrap();
        let saved_previous = fs::read(root.join("previous.json")).unwrap();
        fs::write(root.join("current.json"), b"broken-pointer").unwrap();
        let (recovered, _) = crate::resource_index::state::initial_at(&root, &public);
        assert!(
            activate_at(
                &root,
                verified("sequence-fork", 2, first.data.clone()),
                &recovered,
                &public,
                &cancel,
            )
            .is_err(),
            "历史顺序仍然占用，恢复指针不能允许分叉或降序。"
        );
        assert_eq!(
            fs::read(root.join("current.json")).unwrap(),
            b"broken-pointer"
        );
        assert_eq!(
            fs::read(root.join("previous.json")).unwrap(),
            saved_previous
        );
        // 相同已签名版本可以重新激活，不占用另一份资料的顺序。
        activate_at(
            &root,
            verified("sequence-b", historical_sequence, first.data.clone()),
            &recovered,
            &public,
            &cancel,
        )
        .unwrap();
    }
}
