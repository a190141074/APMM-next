use super::*;
use super::super::publication_tests::{fixture, png};

fn queue(meta: PackageFileMeta, payload: Vec<u8>, count: usize) -> PackageImportQueue {
    let id = new_queue_id();
    PackageImportQueue {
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
    let restored = Arc::new(Mutex::new(None));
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
    let empty = Arc::new(Mutex::new(None));
    assert!(restore_queue(&id, &root, &empty).is_err());
    assert!(empty.lock().unwrap().is_none());
    fs::rename(&image_path, image_path.with_extension("missing")).unwrap();
    assert!(restore_queue(&id, &root, &empty).is_err());
    let mut invalid: serde_json::Value = serde_json::from_slice(&raw).unwrap();
    invalid["files"][0]["meta"]["provenance"]["partId"] = "missing".into();
    fs::write(
        root.join("queue.json"),
        serde_json::to_vec(&invalid).unwrap(),
    )
    .unwrap();
    assert!(restore_queue(&id, &root, &empty).is_err());
    assert!(empty.lock().unwrap().is_none());
}

#[test]
fn publication_queue_legacy_record_without_publications_or_attachments_resumes() {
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
    let restored = Arc::new(Mutex::new(None));
    restore_queue(&id, &root, &restored).unwrap();
    assert!(restored.lock().unwrap().as_ref().unwrap().files[0]
        .meta
        .provenance
        .is_none());
}
