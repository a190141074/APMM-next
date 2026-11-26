use super::*;

#[test]
fn historical_v1_and_v2_headers_remain_readable() {
    let password = "legacy-fixture";
    let salt = [7u8; 16];
    let nonce = [9u8; 12];
    let key = package_key(
        password,
        &salt,
        PACKAGE_V1_KDF_MEMORY_KIB,
        PACKAGE_V1_KDF_ITERATIONS,
        1,
    )
    .unwrap();
    let mut v1 = Vec::from(PACKAGE_MAGIC_V1.as_slice());
    v1.extend_from_slice(&salt);
    v1.extend_from_slice(&nonce);
    let cipher = Aes256Gcm::new_from_slice(&key)
        .unwrap()
        .encrypt(
            Nonce::from_slice(&nonce),
            Payload {
                msg: b"historical payload",
                aad: &v1,
            },
        )
        .unwrap();
    v1.extend_from_slice(&cipher);
    assert_eq!(
        decrypt_package(&v1, password).unwrap(),
        b"historical payload"
    );
    assert!(decrypt_package(&v1, "wrong").is_err());
    let v2 = encrypt_package(b"historical payload", password).unwrap();
    assert_eq!(&v2[..8], PACKAGE_MAGIC_V2);
    assert_eq!(
        decrypt_package(&v2, password).unwrap(),
        b"historical payload"
    );
}

#[test]
fn legacy_same_name_items_reserve_distinct_paths_and_keep_hashes() {
    let root = crate::staging::root().join(format!(
        "astral-package-path-test-{}-{}",
        std::process::id(),
        new_queue_id()
    ));
    let vault = root.join("vault");
    fs::create_dir_all(&root).unwrap();
    let payloads = [
        b"first payload".as_slice(),
        b"second payload".as_slice(),
        b"third payload".as_slice(),
    ];
    let mut reserved = HashSet::new();
    let mut planned = Vec::new();
    for payload in payloads {
        let hash = sha256_bytes(payload);
        let meta = PackageFileMeta {
            category: "cards".into(),
            entity_id: "10007".into(),
            section_key: "hand_card".into(),
            canonical: "UT_HandCard_10007".into(),
            hash,
            ext: ".png".into(),
            source_name: "UT_HandCard_10007.png".into(),
            storage_name: None,
            was_enabled: false,
            entity_name: String::new(),
            section_name: String::new(),
            resource_name: String::new(),
            category_name: String::new(),
            category_order: 1,
            preview_url: None,
            provenance: None,
            manual_classification: false,
            ..Default::default()
        };
        planned.push((
            reserve_package_vault_path(&vault, &meta, &mut reserved).unwrap(),
            payload,
        ));
    }
    let destinations: HashSet<PathBuf> =
        planned.iter().map(|((path, _), _)| path.clone()).collect();
    assert_eq!(destinations.len(), 3);
    for ((path, _), payload) in planned {
        fs::write(&path, payload).unwrap();
        assert_eq!(sha256_file(&path).unwrap(), sha256_bytes(payload));
    }
    let _ = crate::staging::remove(root);
}

#[test]
fn package_import_path_allocation_preserves_existing_vault_file() {
    let root = crate::staging::root().join(format!(
        "astral-package-existing-path-test-{}-{}",
        std::process::id(),
        new_queue_id()
    ));
    let vault = root.join("vault");
    let target_dir = vault.join("cards").join("10007").join("hand_card");
    fs::create_dir_all(&target_dir).unwrap();
    let existing = target_dir.join("UT_HandCard_10007.png");
    fs::write(&existing, b"existing user data").unwrap();
    let existing_hash = sha256_file(&existing).unwrap();
    let meta = PackageFileMeta {
        category: "cards".into(),
        entity_id: "10007".into(),
        section_key: "hand_card".into(),
        canonical: "UT_HandCard_10007".into(),
        hash: sha256_bytes(b"incoming payload"),
        ext: ".png".into(),
        source_name: "UT_HandCard_10007.png".into(),
        storage_name: None,
        was_enabled: false,
        entity_name: String::new(),
        section_name: String::new(),
        resource_name: String::new(),
        category_name: String::new(),
        category_order: 1,
        preview_url: None,
        provenance: None,
        manual_classification: false,
        ..Default::default()
    };
    let (destination, _) = reserve_package_vault_path(&vault, &meta, &mut HashSet::new()).unwrap();
    assert_ne!(destination, existing);
    assert_eq!(sha256_file(&existing).unwrap(), existing_hash);
    let _ = crate::staging::remove(root);
}

#[test]
fn package_storage_name_is_portable_and_legacy_name_falls_back() {
    let mut meta = PackageFileMeta {
        category: "cards".into(),
        entity_id: "10007".into(),
        section_key: "hand_card".into(),
        canonical: "UT_HandCard_10007".into(),
        hash: "a".repeat(64),
        ext: ".png".into(),
        source_name: "UT_HandCard_10007.png".into(),
        storage_name: Some("cards/10007/UT_HandCard_10007_a1b2c3d4.png".into()),
        was_enabled: false,
        entity_name: String::new(),
        section_name: String::new(),
        resource_name: String::new(),
        category_name: String::new(),
        category_order: 1,
        preview_url: None,
        provenance: None,
        manual_classification: false,
        ..Default::default()
    };
    assert_eq!(
        package_storage_name(&meta),
        "UT_HandCard_10007_a1b2c3d4.png"
    );
    meta.storage_name = None;
    assert_eq!(package_storage_name(&meta), "UT_HandCard_10007.png");
}

#[test]
#[ignore = "requires ASTRAL_TEST_10007_DIR pointing at the three source PNGs"]
fn real_10007_pngs_survive_encrypted_roundtrip_and_legacy_path_allocation() {
    let source_dir = PathBuf::from(
        std::env::var_os("ASTRAL_TEST_10007_DIR").expect("set ASTRAL_TEST_10007_DIR"),
    );
    let names = [
        "UT_HandCard_10007.png",
        "UT_HandCard_10007_542e6fbe.png",
        "UT_HandCard_10007_dbf36345.png",
    ];
    let root = crate::staging::root().join(format!(
        "astral-10007-roundtrip-{}-{}",
        std::process::id(),
        new_queue_id()
    ));
    fs::create_dir_all(&root).unwrap();
    let zip_path = root.join("source.zip");
    let target = root.join("10007.apmod");
    let mut payloads = Vec::new();
    let mut files = Vec::new();
    for name in names {
        let bytes = fs::read(source_dir.join(name)).unwrap();
        let hash = sha256_bytes(&bytes);
        payloads.push((hash.clone(), bytes));
        files.push(PackageFileMeta {
            category: "cards".into(),
            entity_id: "10007".into(),
            section_key: "hand_card".into(),
            canonical: "UT_HandCard_10007".into(),
            hash,
            ext: ".png".into(),
            source_name: "UT_HandCard_10007.png".into(),
            storage_name: Some(name.into()),
            was_enabled: false,
            entity_name: String::new(),
            section_name: String::new(),
            resource_name: String::new(),
            category_name: String::new(),
            category_order: 1,
            preview_url: None,
            provenance: None,
            manual_classification: false,
            ..Default::default()
        });
    }
    let manifest = PackageManifest {
        format_version: 3,
        app_version: "test".into(),
        created_at: 0,
        files,
        application_state: None,
        ..Default::default()
    };
    let mut zip = zip::ZipWriter::new(fs::File::create(&zip_path).unwrap());
    let options =
        zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    zip.start_file("manifest.json", options).unwrap();
    zip.write_all(&serde_json::to_vec(&manifest).unwrap())
        .unwrap();
    for (hash, bytes) in &payloads {
        zip.start_file(format!("payload/{hash}"), options).unwrap();
        zip.write_all(bytes).unwrap();
    }
    zip.finish().unwrap();

    let volumes = write_package_v3(
        &zip_path,
        &target,
        "roundtrip-test",
        64 * 1024 * 1024,
        (8192, 1, 1),
    )
    .unwrap();
    let (roundtrip, extracted) =
        unpack_package_v3(&volumes[0], "roundtrip-test", &root.join("unpacked")).unwrap();
    assert_eq!(
        roundtrip
            .files
            .iter()
            .map(|meta| meta.storage_name.as_deref().unwrap())
            .collect::<Vec<_>>(),
        names
    );
    for (path, meta) in extracted.iter().zip(&roundtrip.files) {
        assert_eq!(sha256_file(path).unwrap(), meta.hash);
    }

    let vault = root.join("vault");
    let mut reserved = HashSet::new();
    let destinations: Vec<PathBuf> = roundtrip
        .files
        .iter()
        .map(|source| {
            let mut legacy = source.clone();
            legacy.storage_name = None;
            reserve_package_vault_path(&vault, &legacy, &mut reserved)
                .unwrap()
                .0
        })
        .collect();
    assert_eq!(
        destinations.iter().collect::<HashSet<_>>().len(),
        names.len()
    );
    for ((destination, source), expected) in
        destinations.iter().zip(&extracted).zip(&roundtrip.files)
    {
        fs::copy(source, destination).unwrap();
        assert_eq!(sha256_file(destination).unwrap(), expected.hash);
    }
    let _ = crate::staging::remove(root);
}

#[test]
fn split_roundtrip_and_reject_missing_or_damaged_volume() {
    let root = crate::staging::root().join(format!("astral-v3-test-{}", new_queue_id()));
    fs::create_dir_all(&root).unwrap();
    let zip_path = root.join("source.zip");
    let payload = root.join("source.png");
    let mut bytes = vec![0u8; 18 * 1024 * 1024];
    let mut state = 0x1234_5678u32;
    for byte in &mut bytes {
        state ^= state << 13;
        state ^= state >> 17;
        state ^= state << 5;
        *byte = state as u8;
    }
    fs::write(&payload, &bytes).unwrap();
    let hash = sha256_file(&payload).unwrap();
    let meta = PackageFileMeta {
        category: "heroes".into(),
        entity_id: "112".into(),
        section_key: "avatars".into(),
        canonical: "test".into(),
        hash: hash.clone(),
        ext: ".png".into(),
        source_name: "test.png".into(),
        was_enabled: false,
        storage_name: Some("test.png".into()),
        entity_name: String::new(),
        section_name: String::new(),
        resource_name: String::new(),
        category_name: String::new(),
        category_order: 0,
        preview_url: None,
        provenance: None,
        manual_classification: false,
        ..Default::default()
    };
    let manifest = PackageManifest {
        format_version: 3,
        app_version: "test".into(),
        created_at: 0,
        files: vec![meta],
        application_state: None,
        ..Default::default()
    };
    let mut zip = zip::ZipWriter::new(fs::File::create(&zip_path).unwrap());
    let options =
        zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    zip.start_file("manifest.json", options).unwrap();
    zip.write_all(&serde_json::to_vec(&manifest).unwrap())
        .unwrap();
    zip.start_file(format!("payload/{}", hash), options)
        .unwrap();
    zip.write_all(&bytes).unwrap();
    zip.finish().unwrap();
    drop(bytes);
    let target = root.join("example.apmod");
    let volumes =
        write_package_v3(&zip_path, &target, "secret", 16 * 1024 * 1024, (8192, 1, 1)).unwrap();
    assert!(volumes.len() >= 2);
    let (read_manifest, paths) =
        unpack_package_v3(&volumes[0], "secret", &root.join("ok")).unwrap();
    assert_eq!(read_manifest.files.len(), 1);
    assert_eq!(sha256_file(&paths[0]).unwrap(), hash);
    assert!(unpack_package_v3(&volumes[0], "wrong", &root.join("wrong")).is_err());
    fs::remove_file(volumes.last().unwrap()).unwrap();
    assert!(unpack_package_v3(&volumes[0], "secret", &root.join("missing")).is_err());
    let _ = crate::staging::remove(root);
}
