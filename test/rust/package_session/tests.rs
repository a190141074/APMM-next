// 修改记录：2026-11-27，分开验证可信队列兼容、凭据丢失与载荷完整性。
// Modified by OpenAI - 2026-12-10。
use super::super::publication_tests::{fixture, png};
use super::*;

#[test]
fn package_queue_analysis_returns_its_catalog_revision() {
    let source = queue(PackageFileMeta::default(), Vec::new(), 0);
    let id = source.id.clone();
    let result = super::super::package_import_queue_preview_blocking(
        PackageQueueIdArgs { queue_id: id },
        Arc::new(Mutex::new(Some(source))),
    )
    .unwrap();
    assert_eq!(
        serde_json::to_value(result).unwrap()["catalogRevision"].as_str(),
        Some(crate::resource_index::current().revision.as_str())
    );
}

#[test]
fn package_queue_analysis_preserves_saved_revision_and_accepts_old_metadata() {
    let source = queue(PackageFileMeta::default(), Vec::new(), 0);
    let (saved, encoded) = prepare_queue(&source).unwrap();
    assert_eq!(
        saved.catalog_revision.as_deref(),
        Some(source.catalog_revision.as_str())
    );
    let mut old: serde_json::Value = serde_json::from_slice(&encoded).unwrap();
    old.as_object_mut().unwrap().remove("catalogRevision");
    let old: SavedQueue = serde_json::from_value(old).unwrap();
    assert!(old.catalog_revision.is_none());
}

#[test]
fn package_queue_analysis_rejects_stale_or_mismatched_commit_revision() {
    let mut source = queue(PackageFileMeta::default(), Vec::new(), 0);
    let mutation = Mutex::new(());
    let _guard = mutation.lock().unwrap();
    assert!(super::super::require_queue_catalog(&source, Some("different-analysis")).is_err());
    source.catalog_revision = "old-analysis".into();
    assert!(super::super::require_queue_catalog(&source, None).is_err());
    assert_eq!(source.catalog_revision, "old-analysis");
}

#[test]
fn package_queue_analysis_unlock_pins_saved_revision_before_original_package_verification() {
    let root = crate::staging::create("package-analysis-unlock").unwrap();
    let original = root.join("source.apmod");
    fs::write(&original, b"legacy-package-fixture").unwrap();
    let mut source = queue(PackageFileMeta::default(), Vec::new(), 0);
    source.catalog_revision = "missing-analysis-for-unlock".into();
    source
        .sources
        .push(session_sources::QueueSource::capture(&original.to_string_lossy()).unwrap());
    let id = source.id.clone();
    let state = Arc::new(Mutex::new(Some(source)));
    let directory = root.join("session");
    save_queue(&id, &directory, &state).unwrap();
    let restarted = Arc::new(Mutex::new(None));
    let error = unlock(&id, &directory, &restarted, &HashMap::new()).unwrap_err();
    assert!(error.contains("原索引修订不可用"), "{error}");
    assert!(restarted.lock().unwrap().is_none());
}

fn queue(meta: PackageFileMeta, payload: Vec<u8>, count: usize) -> PackageImportQueue {
    let id = new_queue_id();
    PackageImportQueue {
        catalog_revision: crate::resource_index::current().revision.clone(),
        files: (0..count)
            .map(|index| QueuedPackageFile {
                id: format!("{id}:{index}"),
                meta: meta.clone(),
                bytes: payload.clone(),
                staged_path: None,
            })
            .collect(),
        id,
        application_states: Vec::new(),
        sources: Vec::new(),
    }
}

#[test]
fn publication_queue_compaction_keeps_large_repeated_readme_and_checks_limit_before_writing() {
    let (mut meta, payload, _) = fixture();
    meta.provenance
        .as_mut()
        .unwrap()
        .publication
        .as_mut()
        .unwrap()
        .readme = "r".repeat(32 * 1024);
    let mut source = queue(meta.clone(), payload, 600);
    let (saved, encoded) = prepare_queue(&source).unwrap();
    assert_eq!(saved.publications.len(), 1);
    assert_eq!(saved.attachments.len(), 2);
    assert!(encoded.len() < 1024 * 1024);
    let mut saved: SavedQueue = serde_json::from_slice(&encoded).unwrap();
    publication_metadata::hydrate(
        saved.files.iter_mut().map(|file| &mut file.meta),
        &saved.publications,
    )
    .unwrap();
    assert_eq!(saved.files[599].meta.provenance, meta.provenance);
    assert_eq!(source.files[0].meta.provenance, meta.provenance);
    source.files[0].meta.source_name = "x".repeat(MAX_QUEUE_BYTES);
    assert!(prepare_queue(&source).err().unwrap().contains("16 MiB"));
}

#[test]
fn publication_queue_resume_retains_metadata_and_checks_its_own_image_copy() {
    let (meta, payload, images) = fixture();
    for (image, bytes) in meta
        .provenance
        .as_ref()
        .unwrap()
        .publication
        .as_ref()
        .unwrap()
        .images
        .iter()
        .zip(&images)
    {
        crate::publication::put_image(bytes, &image.name).unwrap();
    }
    let source = queue(meta.clone(), payload, 2);
    let id = source.id.clone();
    let state = Arc::new(Mutex::new(Some(source)));
    let root = crate::staging::create("publication-session").unwrap();
    save_queue(&id, &root, &state).unwrap();
    let raw = fs::read(root.join("queue.json")).unwrap();
    let saved: SavedQueue = serde_json::from_slice(&raw).unwrap();
    assert_eq!(saved.publications.len(), 1);
    assert_eq!(saved.attachments.len(), 2);
    for secret in ["password", "decryptionKey", "credential"] {
        assert!(!String::from_utf8_lossy(&raw).contains(secret));
    }
    let restored = state;
    restore_queue(&id, &root, &restored).unwrap();
    let slot = restored.lock().unwrap();
    let queue = slot.as_ref().unwrap();
    assert_eq!(queue.files.len(), 2);
    assert_eq!(queue.files[1].meta.provenance, meta.provenance);
    assert!(queue.files[0].staged_path.is_some());
    drop(slot);
    // 全局缓存仍然可读时，会话损坏也必须报错，不能偷偷跳过附件。
    let image_path = root.join(&saved.attachments[0].path);
    let mut bad = fs::read(&image_path).unwrap();
    bad[0] ^= 1;
    fs::write(&image_path, bad).unwrap();
    assert!(restore_queue(&id, &root, &restored)
        .unwrap_err()
        .contains("附件大小或摘要校验失败"));
    fs::rename(&image_path, image_path.with_extension("missing")).unwrap();
    assert!(restore_queue(&id, &root, &restored)
        .unwrap_err()
        .contains("会话图片缺失"));
    let mut invalid: serde_json::Value = serde_json::from_slice(&raw).unwrap();
    invalid["files"][0]["meta"]["provenance"]["partId"] = "missing".into();
    fs::write(
        root.join("queue.json"),
        serde_json::to_vec(&invalid).unwrap(),
    )
    .unwrap();
    assert!(restore_queue(&id, &root, &restored)
        .unwrap_err()
        .contains("子包不存在"));
    assert_eq!(restored.lock().unwrap().as_ref().unwrap().files.len(), 2);
}

#[test]
fn publication_queue_legacy_record_without_publications_or_attachments_resumes_with_trusted_queue()
{
    let payload = png(8);
    let meta = PackageFileMeta {
        hash: sha256_bytes(&payload),
        ext: ".png".into(),
        source_name: "cursor_up.png".into(),
        ..Default::default()
    };
    let source = queue(meta, payload, 1);
    let id = source.id.clone();
    let state = Arc::new(Mutex::new(Some(source)));
    let root = crate::staging::create("publication-session-legacy").unwrap();
    save_queue(&id, &root, &state).unwrap();
    let value: serde_json::Value =
        serde_json::from_slice(&fs::read(root.join("queue.json")).unwrap()).unwrap();
    assert!(value.get("publications").is_none());
    assert!(value.get("attachments").is_none());
    let restored = state;
    restore_queue(&id, &root, &restored).unwrap();
    assert!(restored.lock().unwrap().as_ref().unwrap().files[0]
        .meta
        .provenance
        .is_none());
}

#[test]
fn legacy_package_session_requires_reopening_without_a_trusted_queue() {
    let payload = png(9);
    let source = queue(
        PackageFileMeta {
            hash: sha256_bytes(&payload),
            ext: ".png".into(),
            source_name: "cursor_up.png".into(),
            ..Default::default()
        },
        payload,
        1,
    );
    let id = source.id.clone();
    let state = Arc::new(Mutex::new(Some(source)));
    let root = crate::staging::create("legacy-session-credentials").unwrap();
    save_queue(&id, &root, &state).unwrap();
    let restarted = Arc::new(Mutex::new(None));
    assert!(restore_queue(&id, &root, &restarted)
        .unwrap_err()
        .contains("重新打开原包"));
    assert!(restarted.lock().unwrap().is_none());
    restore_queue(&id, &root, &state).unwrap();
}

#[test]
fn package_session_requires_source_credentials_after_queue_loss() {
    let root = crate::staging::create("session-source-credentials").unwrap();
    let payload = png(8);
    let meta = PackageFileMeta {
        hash: sha256_bytes(&payload),
        ext: ".png".into(),
        source_name: "cursor_up.png".into(),
        ..Default::default()
    };
    let manifest = PackageManifest {
        format_version: 2,
        files: vec![meta.clone()],
        ..Default::default()
    };
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let options = zip::write::SimpleFileOptions::default();
    zip.start_file("manifest.json", options).unwrap();
    zip.write_all(&serde_json::to_vec(&manifest).unwrap())
        .unwrap();
    zip.start_file(format!("payload/{}", meta.hash), options)
        .unwrap();
    zip.write_all(&payload).unwrap();
    let path = root.join("source.apmod");
    let password = "test-only-source-secret";
    fs::write(
        &path,
        encrypt_package(&zip.finish().unwrap().into_inner(), password).unwrap(),
    )
    .unwrap();
    let mut source = queue(meta, payload, 0);
    let id = source.id.clone();
    source.files.clear();
    let state = Arc::new(Mutex::new(Some(source)));
    package_import_queue_add_blocking(
        serde_json::from_value(serde_json::json!({
            "queueId": id, "path": path, "password": password
        }))
        .unwrap(),
        state.clone(),
    )
    .unwrap();
    let saved = root.join("session");
    save_queue(&id, &saved, &state).unwrap();
    *state.lock().unwrap() = None;
    let restarted = Arc::new(Mutex::new(None));
    assert!(
        restore_queue(&id, &saved, &restarted).is_err(),
        "重启后不能仅凭已解密暂存绕过来源和密码验证"
    );
    assert!(restarted.lock().unwrap().is_none());
    let wrong = HashMap::from([(path.to_string_lossy().into_owned(), "wrong".into())]);
    assert!(unlock(&id, &saved, &restarted, &wrong).is_err());
    assert!(restarted.lock().unwrap().is_none());
    let passwords = HashMap::from([(path.to_string_lossy().into_owned(), password.into())]);
    unlock(&id, &saved, &restarted, &passwords).unwrap();
    restore_queue(&id, &saved, &restarted).unwrap();
    let payload_path = saved.join("payload/00000.png");
    let verified_payload = fs::read(&payload_path).unwrap();
    fs::write(&payload_path, b"changed-payload").unwrap();
    *restarted.lock().unwrap() = None;
    assert!(unlock(&id, &saved, &restarted, &passwords)
        .unwrap_err()
        .contains("会话载荷缺失或发生变化"));
    assert!(restarted.lock().unwrap().is_none());
    fs::write(&payload_path, verified_payload).unwrap();
    unlock(&id, &saved, &restarted, &passwords).unwrap();
    let original = fs::read(&path).unwrap();
    fs::write(&path, b"changed-package").unwrap();
    assert!(restore_queue(&id, &saved, &restarted).is_err());
    fs::write(&path, &original).unwrap();
    fs::rename(&path, root.join("original.apmod")).unwrap();
    fs::write(&path, original).unwrap();
    assert!(
        restore_queue(&id, &saved, &restarted).is_err(),
        "同名同内容的新文件也不能冒充原包身份"
    );
    let raw = fs::read_to_string(saved.join("queue.json")).unwrap();
    assert!(!raw.contains(password));
}
