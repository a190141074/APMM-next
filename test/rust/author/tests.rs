// Modified by OpenAI - 2026-12-01
//! 草稿、不可变快照和来源协议的隔离文件验证，不调用真实系统凭据库。
use super::*;

#[test]
fn author_library_shared_path_keeps_requested_canonical_and_rejects_legacy_ambiguity() {
    let mut lib = Library::default();
    let work_dir = std::env::var_os("APMM_WORK_DIR")
        .filter(|value| !value.is_empty())
        .expect("author 测试必须设置非空 APMM_WORK_DIR");
    let vault = PathBuf::from(work_dir)
        .join("test/rust/author/shared-vault")
        .join(uuid::Uuid::new_v4().to_string());
    fs::create_dir_all(&vault).unwrap();
    let entry = FileEntry {
        hash: "shared-content".into(),
        rel_path: "shared.png".into(),
        source_name: "第一个槽位.png".into(),
        ..Default::default()
    };
    for canonical in ["UT_HandCard_10007", "UT_HandCard_10008"] {
        let slot = crate::management_tests::slot(canonical);
        let mut file = entry.clone();
        file.source_name = format!("{canonical}.png");
        get_resource(
            &mut lib,
            &slot.category,
            &slot.hero_id,
            &slot.section_key,
            &slot.canonical,
        )
        .files
        .push(file);
    }
    let path = vault.join("shared.png");
    assert!(sources::library_file(&lib, &vault, &path, None)
        .unwrap_err()
        .contains("多个槽位"));
    for canonical in ["UT_HandCard_10008", "UT_HandCard_10007"] {
        let (selected, file) = sources::library_file(&lib, &vault, &path, Some(canonical)).unwrap();
        assert_eq!(selected, canonical);
        assert_eq!(file.source_name, format!("{canonical}.png"));
        assert_eq!(file.hash, "shared-content");
    }
    assert!(sources::library_file(&lib, &vault, &path, Some("UT_HandCard_10009")).is_err());
    assert!(sources::library_file(
        &lib,
        &vault,
        &vault.join("missing.png"),
        Some("UT_HandCard_10007")
    )
    .is_err());
}
#[test]
#[ignore = "需要独立 ASTRAL_DEV_DATA_DIR，使用 --include-ignored 验收"]
fn author_draft_snapshot_preserves_bytes_and_rejects_stale_save() {
    assert!(
        std::env::var("ASTRAL_DEV_DATA_DIR").is_ok(),
        "必须指定隔离数据目录"
    );
    let draft = store::author_new(None).unwrap();
    let root = crate::staging::create("author-test").unwrap();
    let source = root.join("UT_HandCard_10001.png");
    crate::management_tests::png(&source, 74);
    let original = fs::read(&source).unwrap();
    let mut draft = tauri::async_runtime::block_on(sources::author_add_source(
        draft.id.clone(),
        source.to_string_lossy().into(),
        String::new(),
        false,
    ))
    .unwrap();
    draft.metadata = AuthorMetadata {
        title: "测试".into(),
        description: "保留原始字节".into(),
        version: "1".into(),
        ..Default::default()
    };
    let stale = draft.clone();
    let draft = store::author_save(draft).unwrap();
    assert!(store::author_save(stale).is_err());
    let work = AuthorWork {
        id: uuid::Uuid::new_v4().to_string(),
        ..Default::default()
    };
    let snapshot = snapshot::create(draft.clone(), &work).unwrap();
    let retry = snapshot::create(draft.clone(), &work).unwrap();
    assert_eq!(snapshot.preview.id, retry.preview.id);
    assert_eq!(snapshot.archive_hash, retry.archive_hash);
    let mut zip = zip::ZipArchive::new(
        fs::File::open(
            snapshot::path(&snapshot.preview.id)
                .unwrap()
                .join("upload.zip"),
        )
        .unwrap(),
    )
    .unwrap();
    let mut stored = Vec::new();
    zip.by_name(&format!("{}.png", draft.files[0].id))
        .unwrap()
        .read_to_end(&mut stored)
        .unwrap();
    assert_eq!(stored, original);
    assert_eq!(snapshot.preview.added.len(), 1);
    let mut changed = draft.clone();
    changed.metadata.title = "后续修改".into();
    let next = snapshot::create(changed, &work).unwrap();
    assert_ne!(snapshot.preview.id, next.preview.id);
    assert_eq!(
        snapshot::read(&snapshot.preview.id)
            .unwrap()
            .preview
            .draft
            .metadata
            .title,
        "测试"
    );
    assert!(crate::task_history::retry_args(
        "author-upload",
        &serde_json::json!({"authorization":"secret"})
    )
    .is_none());
    assert!(crate::task_history::retry_args(
        "author-upload",
        &serde_json::json!({"id":snapshot.preview.id})
    )
    .is_some());
}

#[test]
#[ignore = "需要独立 ASTRAL_DEV_DATA_DIR，使用 --include-ignored 验收"]
fn author_delete_draft_preserves_receipts_and_shared_blobs() {
    assert!(std::env::var("ASTRAL_DEV_DATA_DIR").is_ok());
    let before = store::author_state().unwrap();
    let retained = store::author_new(None).unwrap();
    let deleted = store::author_new(None).unwrap();
    let hash = store::put_blob(b"shared author image").unwrap();
    let shared_image = AuthorFile {
        id: "shared-image".into(),
        sha256: hash.clone(),
        ..Default::default()
    };
    let receipt = AuthorReceipt {
        id: uuid::Uuid::new_v4().to_string(),
        draft_id: deleted.id.clone(),
        status: "exported".into(),
        ..Default::default()
    };
    {
        let _guard = store::lock().unwrap();
        let mut state = store::load().unwrap();
        for draft in state
            .drafts
            .iter_mut()
            .filter(|draft| draft.id == retained.id || draft.id == deleted.id)
        {
            draft.images.push(shared_image.clone());
        }
        state.receipts.push(receipt.clone());
        store::save(&state).unwrap();
    }

    store::author_delete_draft(deleted.id.clone()).unwrap();

    let state = store::author_state().unwrap();
    assert_eq!(state.drafts.len(), before.drafts.len() + 1);
    let retained = state
        .drafts
        .iter()
        .find(|draft| draft.id == retained.id)
        .unwrap();
    assert_eq!(retained.images.last().unwrap().sha256, hash);
    assert_eq!(state.receipts.len(), before.receipts.len() + 1);
    let stored_receipt = state
        .receipts
        .iter()
        .find(|item| item.id == receipt.id)
        .unwrap();
    assert_eq!(stored_receipt.draft_id, deleted.id);
    assert!(store::blob(&hash).unwrap().exists());
    // 删除后到达的自动保存必须失败，不能重新创建已经确认删除的草稿。
    assert!(store::author_save(deleted.clone())
        .unwrap_err()
        .contains("草稿不存在"));
    assert!(!store::author_state()
        .unwrap()
        .drafts
        .iter()
        .any(|draft| draft.id == deleted.id));
    assert!(store::author_delete_draft(deleted.id).is_err());
    assert!(store::author_delete_draft("invalid-id".into()).is_err());
}

#[test]
fn author_credential_backup_crypto_rejects_wrong_password() {
    let secret = b"isolated synthetic credential";
    let encrypted = crate::packages::encrypt_package(secret, "password-12345").unwrap();
    assert!(!encrypted
        .windows(secret.len())
        .any(|window| window == secret));
    assert_eq!(
        crate::packages::decrypt_package(&encrypted, "password-12345").unwrap(),
        secret
    );
    assert!(crate::packages::decrypt_package(&encrypted, "wrong").is_err());
}

#[test]
#[ignore = "需要独立 ASTRAL_DEV_DATA_DIR，使用 --include-ignored 验收"]
fn author_offline_export_restore_without_credentials() {
    assert!(std::env::var("ASTRAL_DEV_DATA_DIR").is_ok());
    let root = crate::staging::create("author-offline").unwrap();
    let source = root.join("UT_HandCard_10001.png");
    crate::management_tests::png(&source, 82);
    let draft = store::author_new(None).unwrap();
    let mut draft = tauri::async_runtime::block_on(sources::author_add_source(
        draft.id,
        source.to_string_lossy().into(),
        String::new(),
        false,
    ))
    .unwrap();
    draft.metadata = AuthorMetadata {
        title: "离线往返".into(),
        author: "作者第一行\n作者第二行".into(),
        artist: "画师测试".into(),
        author_urls: vec!["https://example.com/author".into()],
        artist_urls: vec!["https://example.com/artist".into()],
        source_url: "https://example.com/source".into(),
        description: "不需要服务或凭据".into(),
        version: "1.0".into(),
        ..Default::default()
    };
    let draft = store::author_save(draft).unwrap();
    let draft = tauri::async_runtime::block_on(cover::author_set_cover(
        draft.id.clone(),
        draft.revision,
        source.to_string_lossy().into(),
    ))
    .unwrap();
    let preview =
        tauri::async_runtime::block_on(snapshot::author_preflight(draft.id.clone())).unwrap();
    let export = root.join("submission.zip");
    let export_package = || tauri::async_runtime::block_on(snapshot::author_export(
        preview.id.clone(),
        export.to_string_lossy().into(),
    ));
    export_package().unwrap();
    let receipts = store::author_state().unwrap().receipts;
    assert_eq!(
        receipts
            .iter()
            .find(|item| item.id == preview.id)
            .unwrap()
            .status,
        "exported"
    );
    assert!(export_package().is_err());
    let empty = store::author_new(None).unwrap();
    let restored = offline::import(&empty.id, &export).unwrap().unwrap();
    assert_eq!(restored.metadata, draft.metadata);
    assert_eq!(restored.files[0].sha256, draft.files[0].sha256);
    assert_eq!(restored.images[0].sha256, draft.images[0].sha256);
    assert_eq!(restored.work_id, preview.draft.work_id);
    assert!(offline::import(&restored.id, &export).is_err());
    if let Ok(destination) = std::env::var("APMM_WORKSHOP_EXPORT_FIXTURE") {
        fs::copy(export, destination).unwrap();
    }
}
