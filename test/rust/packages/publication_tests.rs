use super::*;
use crate::management_types::Provenance;
use crate::publication::{PublicationImage, PublicationInfo, PublicationPart};

pub(super) fn png(seed: u8) -> Vec<u8> {
    let mut output = Cursor::new(Vec::new());
    image::RgbaImage::from_pixel(2, 2, image::Rgba([seed, 31, 97, 255]))
        .write_to(&mut output, image::ImageFormat::Png)
        .unwrap();
    output.into_inner()
}

pub(super) fn fixture() -> (PackageFileMeta, Vec<u8>, Vec<Vec<u8>>) {
    let payload = png(1);
    let images = vec![png(2), png(3)];
    let info = PublicationInfo {
        title: "作品标题".into(),
        description: "作品说明\n第二段".into(),
        readme: "# 使用说明\n保持 UTF-8 内容".into(),
        parts: vec![
            PublicationPart {
                id: "base".into(),
                title: "基础包".into(),
                ..Default::default()
            },
            PublicationPart {
                id: "portrait".into(),
                title: "立绘".into(),
                parent_id: "base".into(),
                description: "子包说明".into(),
            },
        ],
        images: images
            .iter()
            .enumerate()
            .map(|(i, bytes)| PublicationImage {
                name: format!("preview-{i}.png"),
                sha256: sha256_bytes(bytes),
                bytes: bytes.len() as u64,
            })
            .collect(),
    };
    let meta = PackageFileMeta {
        category: "heroes".into(),
        entity_id: "cursor".into(),
        section_key: "cursor".into(),
        canonical: "cursor_up".into(),
        source_name: "cursor_up.png".into(),
        hash: sha256_bytes(&payload),
        ext: ".png".into(),
        provenance: Some(Provenance {
            author: "模组作者".into(),
            author_urls: vec!["https://example.test/author".into()],
            artist: "画师".into(),
            artist_urls: vec!["https://example.test/artist".into()],
            source_url: "https://example.test/source".into(),
            version: "2.1".into(),
            publication: Some(info),
            part_id: "portrait".into(),
            ..Default::default()
        }),
        ..Default::default()
    };
    (meta, payload, images)
}

fn manifest(files: Vec<PackageFileMeta>, version: u8) -> PackageManifest {
    PackageManifest {
        format_version: version,
        app_version: "test".into(),
        files,
        ..Default::default()
    }
}

fn zip_bytes(manifest: &PackageManifest, payload: &[u8], images: &[Vec<u8>]) -> Vec<u8> {
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let options =
        zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    zip.start_file("manifest.json", options).unwrap();
    zip.write_all(&serde_json::to_vec(manifest).unwrap())
        .unwrap();
    if !manifest.files.is_empty() {
        zip.start_file(format!("payload/{}", manifest.files[0].hash), options)
            .unwrap();
        zip.write_all(payload).unwrap();
    }
    for bytes in images {
        zip.start_file(attachments::attachment_path(&sha256_bytes(bytes)), options)
            .unwrap();
        zip.write_all(bytes).unwrap();
    }
    zip.finish().unwrap().into_inner()
}

#[test]
fn publication_manifest_deduplicates_images_and_roundtrips_provenance() {
    let (meta, payload, mut images) = fixture();
    let mut second = meta.clone();
    second
        .provenance
        .as_mut()
        .unwrap()
        .publication
        .as_mut()
        .unwrap()
        .images[0]
        .name = "same-image-other-name.png".into();
    let mut source = manifest(vec![meta.clone(), meta.clone(), second.clone()], 3);
    let attachments = attachments::prepare(&mut source).unwrap();
    assert_eq!(attachments.len(), 2);
    assert_eq!(source.publications.len(), 2);
    assert!(source.files[0]
        .provenance
        .as_ref()
        .unwrap()
        .publication
        .is_none());
    assert_eq!(
        source.files[0].publication_ref,
        source.files[1].publication_ref
    );
    let bytes = zip_bytes(&source, &payload, &images);
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
    let decoded = attachments::read_manifest(&mut zip, &[3], PACKAGE_MAX_FILES).unwrap();
    assert_eq!(decoded.files.len(), 3); // 两张附件从不成为游戏候选。
    assert_eq!(decoded.files[0].provenance, meta.provenance);
    assert_eq!(decoded.files[2].provenance, second.provenance);
    assert!(decoded.files[0].publication_ref.is_empty());
    assert_eq!(
        normalized_package_meta(&decoded.files[0]).provenance,
        meta.provenance
    );
    let image = meta
        .provenance
        .as_ref()
        .unwrap()
        .publication
        .as_ref()
        .unwrap()
        .images[0]
        .clone();
    assert_eq!(
        attachments::read_image(Cursor::new(&images[0]), &image).unwrap(),
        images[0]
    );
    images[0][0] ^= 1;
    assert!(attachments::read_image(Cursor::new(&images[0]), &image).is_err());
}

#[test]
fn publication_rejects_missing_hash_size_path_duplicates_and_invalid_parts() {
    let (meta, payload, images) = fixture();
    let mut source = manifest(vec![meta.clone()], 3);
    attachments::prepare(&mut source).unwrap();
    let mut zip =
        zip::ZipArchive::new(Cursor::new(zip_bytes(&source, &payload, &images[..1]))).unwrap();
    assert!(
        attachments::read_manifest(&mut zip, &[3], PACKAGE_MAX_FILES)
            .unwrap_err()
            .contains("缺少")
    );
    let hydrated = vec![meta.clone()];
    let mut bad = source.attachments.clone();
    bad[0].path = "../outside.png".into();
    assert!(attachments::validate_list(&hydrated, &bad).is_err());
    let mut bad = source.attachments.clone();
    bad[0].bytes += 1;
    assert!(attachments::validate_list(&hydrated, &bad).is_err());
    let bad = vec![source.attachments[0].clone(), source.attachments[0].clone()];
    assert!(attachments::validate_list(&hydrated, &bad).is_err());
    let mut invalid = meta.clone();
    invalid.provenance.as_mut().unwrap().part_id = "missing".into();
    assert!(attachments::prepare(&mut manifest(vec![invalid], 3)).is_err());
    let mut invalid = meta;
    invalid.provenance.as_mut().unwrap().publication = None;
    assert!(attachments::prepare(&mut manifest(vec![invalid], 3)).is_err());
    source.files[0].provenance.as_mut().unwrap().part_id = "missing".into();
    let mut zip = zip::ZipArchive::new(Cursor::new(zip_bytes(&source, &payload, &images))).unwrap();
    assert!(attachments::read_manifest(&mut zip, &[3], PACKAGE_MAX_FILES).is_err());
}

#[test]
fn publication_zip_duplicate_and_unlisted_png_cannot_become_attachments() {
    let (mut meta, payload, _) = fixture();
    meta.provenance = None;
    let source = manifest(vec![meta], 3);
    let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let options = zip::write::SimpleFileOptions::default();
    for name in ["manifest.json", "MANIFEST.JSON"] {
        zip.start_file(name, options).unwrap();
        zip.write_all(&serde_json::to_vec(&source).unwrap())
            .unwrap();
    }
    let mut duplicate =
        zip::ZipArchive::new(Cursor::new(zip.finish().unwrap().into_inner())).unwrap();
    assert!(attachments::read_manifest(&mut duplicate, &[3], PACKAGE_MAX_FILES).is_err());
    let mut zip = zip::ZipArchive::new(Cursor::new(zip_bytes(&source, &payload, &[]))).unwrap();
    let decoded = attachments::read_manifest(&mut zip, &[3], PACKAGE_MAX_FILES).unwrap();
    assert!(decoded.attachments.is_empty());
    assert!(decoded.files[0].provenance.is_none());
    // 根目录中的普通 PNG 不是显式附件，也不能被推断成封面或候选。
    let mut unrelated = zip::ZipWriter::new(Cursor::new(Vec::new()));
    unrelated.start_file("manifest.json", options).unwrap();
    unrelated
        .write_all(&serde_json::to_vec(&source).unwrap())
        .unwrap();
    unrelated.start_file("cover.png", options).unwrap();
    unrelated.write_all(&png(4)).unwrap();
    let mut unrelated =
        zip::ZipArchive::new(Cursor::new(unrelated.finish().unwrap().into_inner())).unwrap();
    let decoded = attachments::read_manifest(&mut unrelated, &[3], PACKAGE_MAX_FILES).unwrap();
    assert_eq!(decoded.files.len(), 1);
    assert!(decoded.attachments.is_empty());
    assert!(decoded.files[0].provenance.is_none());
    let mut unlisted =
        zip::ZipArchive::new(Cursor::new(zip_bytes(&source, &payload, &[png(4)]))).unwrap();
    assert!(attachments::read_manifest(&mut unlisted, &[3], PACKAGE_MAX_FILES).is_err());
}

#[test]
fn publication_manifest_limits_include_attachments_and_preserve_large_readme() {
    let (mut meta, payload, images) = fixture();
    meta.provenance
        .as_mut()
        .unwrap()
        .publication
        .as_mut()
        .unwrap()
        .readme = "r".repeat(32 * 1024);
    let mut source = manifest(vec![meta.clone(); 600], 3);
    assert!(serde_json::to_vec(&source).unwrap().len() > PACKAGE_MAX_MANIFEST_BYTES);
    attachments::prepare(&mut source).unwrap();
    assert!(attachments::encoded_manifest(&source).unwrap().len() < 1024 * 1024);
    let bytes = zip_bytes(&source, &payload, &images);
    let mut zip = zip::ZipArchive::new(Cursor::new(&bytes)).unwrap();
    assert!(attachments::read_manifest(&mut zip, &[3], 601).is_err());
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
    let decoded = attachments::read_manifest(&mut zip, &[3], 602).unwrap();
    assert_eq!(decoded.files[599].provenance, meta.provenance);
    source.files[0].source_name = "x".repeat(PACKAGE_MAX_MANIFEST_BYTES);
    assert!(attachments::encoded_manifest(&source).is_err());
    let mut oversized =
        zip::ZipArchive::new(Cursor::new(zip_bytes(&source, &payload, &images))).unwrap();
    assert!(attachments::read_manifest(&mut oversized, &[3], PACKAGE_MAX_FILES).is_err());
}

fn legacy_package(bytes: &[u8], version: u8) -> Vec<u8> {
    if version == 2 {
        return encrypt_package_with_params(bytes, "fixture", 8192, 1, 1).unwrap();
    }
    let salt = [7u8; 16];
    let nonce = [9u8; 12];
    let key = package_key(
        "fixture",
        &salt,
        PACKAGE_V1_KDF_MEMORY_KIB,
        PACKAGE_V1_KDF_ITERATIONS,
        1,
    )
    .unwrap();
    let mut header = Vec::from(PACKAGE_MAGIC_V1.as_slice());
    header.extend_from_slice(&salt);
    header.extend_from_slice(&nonce);
    let encrypted = Aes256Gcm::new_from_slice(&key)
        .unwrap()
        .encrypt(
            Nonce::from_slice(&nonce),
            Payload {
                msg: bytes,
                aad: &header,
            },
        )
        .unwrap();
    header.extend_from_slice(&encrypted);
    header
}

#[test]
fn publication_v1_v2_v3_package_and_author_contract_roundtrip() {
    let (meta, payload, images) = fixture();
    let root = crate::staging::create("publication-roundtrip").unwrap();
    for version in 1..=3 {
        let mut source = manifest(vec![meta.clone()], version);
        attachments::prepare(&mut source).unwrap();
        let bytes = zip_bytes(&source, &payload, &images);
        let target = root.join(format!("version-{version}.apmod"));
        let path = if version == 3 {
            let source_zip = root.join("input.zip");
            fs::write(&source_zip, &bytes).unwrap();
            write_package_v3(
                &source_zip,
                &target,
                "fixture",
                PACKAGE_MIN_VOLUME_BYTES,
                (8192, 1, 1),
            )
            .unwrap()[0]
                .clone()
        } else {
            fs::write(&target, legacy_package(&bytes, version)).unwrap();
            target.to_string_lossy().to_string()
        };
        let files = author_package_files(&path, "fixture").unwrap();
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].0.provenance, meta.provenance);
        assert_eq!(files[0].1, payload);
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
            assert_eq!(crate::publication::read_image(image).unwrap(), *bytes);
        }
        if version < 3 {
            assert!(package_contents_bounded(&path, "fixture", 256 * 1024 * 1024, 2).is_err());
        } else {
            assert!(unpack_package_v3_bounded(
                &path,
                "fixture",
                &root.join("limited"),
                payload.len() as u64,
                3
            )
            .is_err());
        }
    }
}

#[test]
fn publication_legacy_manifest_without_new_fields_remains_readable() {
    let (mut meta, payload, _) = fixture();
    meta.provenance = None;
    let root = crate::staging::create("publication-legacy").unwrap();
    for version in 1..=2 {
        let source = manifest(vec![meta.clone()], version);
        let bytes = zip_bytes(&source, &payload, &[]);
        let path = root.join(format!("legacy-{version}.apmod"));
        fs::write(&path, legacy_package(&bytes, version)).unwrap();
        let (decoded, data) = package_contents(path.to_str().unwrap(), "fixture").unwrap();
        assert!(decoded.files[0].provenance.is_none());
        assert!(decoded.files[0].publication_ref.is_empty());
        assert_eq!(data, vec![payload.clone()]);
    }
}

fn reject_fixture_private_key(value: &serde_json::Value) {
    match value {
        serde_json::Value::Object(fields) => {
            assert!(
                !fields
                    .keys()
                    .any(|key| key.eq_ignore_ascii_case("privateKey")
                        || key.eq_ignore_ascii_case("private_key")),
                "公开跨语言 fixture 禁止包含私钥字段"
            );
            for value in fields.values() {
                reject_fixture_private_key(value);
            }
            if let Some(payload) = fields.get("payload").and_then(serde_json::Value::as_str) {
                let bytes =
                    base64::Engine::decode(&base64::engine::general_purpose::STANDARD, payload)
                        .expect("公开 catalog payload 必须是有效 Base64");
                let decoded: serde_json::Value =
                    serde_json::from_slice(&bytes).expect("公开 catalog payload 必须是 JSON");
                reject_fixture_private_key(&decoded);
            }
        }
        serde_json::Value::Array(items) => {
            for value in items {
                reject_fixture_private_key(value);
            }
        }
        _ => {}
    }
}

fn publication_roundtrip_wry_test_app() -> tauri::App<tauri::Wry> {
    let builder = tauri::Builder::<tauri::Wry>::new();
    #[cfg(any(windows, target_os = "linux"))]
    let builder = builder.any_thread();
    builder
        .build(tauri::test::mock_context(tauri::test::noop_assets()))
        .expect("创建无窗口 Tauri 测试宿主失败")
}

#[test]
#[ignore = "需要已安装 Python publication fixture、expected Work 与独立数据目录；见 APMM_PUBLICATION_FIXTURE_DIR"]
fn publication_roundtrip_installed_candidate_exports_apmod() {
    let fixture_root = PathBuf::from(
        std::env::var("APMM_PUBLICATION_FIXTURE_DIR")
            .expect("缺少公开 Python catalog fixture 目录"),
    );
    let data_root = PathBuf::from(
        std::env::var("ASTRAL_DEV_DATA_DIR")
            .expect("必须设置独立 Rust 数据目录 ASTRAL_DEV_DATA_DIR"),
    );
    let fixture_root = fs::canonicalize(&fixture_root).expect("公开 fixture 目录不存在");
    assert!(fixture_root.is_dir(), "公开 fixture 路径必须是目录");
    let data_root = fs::canonicalize(&data_root).expect("独立数据目录不存在");
    assert!(data_root.is_dir(), "ASTRAL_DEV_DATA_DIR 必须是目录");

    let mut public_json_count = 0usize;
    for entry in fs::read_dir(&fixture_root).expect("读取公开 fixture 目录失败") {
        let entry = entry.expect("读取公开 fixture 文件项失败");
        assert!(
            entry
                .file_type()
                .expect("读取 fixture 文件类型失败")
                .is_file(),
            "公开 fixture 只能包含平铺普通文件"
        );
        let name = entry.file_name().to_string_lossy().to_string();
        assert!(
            !name.to_ascii_lowercase().contains("private"),
            "公开 fixture 禁止私钥文件"
        );
        if entry
            .path()
            .extension()
            .and_then(|extension| extension.to_str())
            == Some("json")
        {
            let value: serde_json::Value = serde_json::from_slice(
                &fs::read(entry.path()).expect("读取公开 fixture JSON 失败"),
            )
            .expect("公开 fixture JSON 无效");
            reject_fixture_private_key(&value);
            public_json_count += 1;
        }
    }
    assert!(public_json_count > 0, "fixture 必须包含公开 JSON catalog");

    let expected_path = data_root.join("publication-roundtrip-expected.json");
    let work: crate::workshop::Work = serde_json::from_slice(
        &fs::read(&expected_path)
            .expect("先运行 workshop Python catalog 安装 fixture 测试以生成 expected Work"),
    )
    .expect("expected Work JSON 无效");
    assert!(!work.files.is_empty(), "expected Work 必须包含候选载荷");
    assert!(
        !work.images.is_empty(),
        "expected Work 必须包含明确图片附件"
    );

    let expected_publication = PublicationInfo {
        title: work.title.clone(),
        description: work.description.clone(),
        readme: work.readme.clone(),
        parts: work.parts.clone(),
        images: work
            .images
            .iter()
            .map(|image| PublicationImage {
                name: image.source().to_string(),
                sha256: image.sha256.clone(),
                bytes: image.bytes,
            })
            .collect(),
    };
    let candidates = package_export_candidates();
    let mut selections = Vec::with_capacity(work.files.len());
    for source in &work.files {
        let matching: Vec<_> = candidates
            .iter()
            .filter(|candidate| {
                candidate.canonical == source.canonical
                    && candidate.hash.eq_ignore_ascii_case(&source.sha256)
            })
            .collect();
        assert_eq!(
            matching.len(),
            1,
            "fixture 候选必须唯一；拒绝缺失或冲突来源 {} / {}",
            source.canonical,
            source.sha256
        );
        let candidate = matching[0];
        assert_eq!(
            candidate.source_name,
            source.source(),
            "候选来源文件名与 signed Work 不一致"
        );
        let provenance = candidate
            .provenance
            .as_ref()
            .expect("已安装候选必须保留署名资料");
        assert_eq!(provenance.author, work.author);
        assert_eq!(provenance.artist, work.artist);
        assert_eq!(provenance.author_urls, work.author_urls);
        assert_eq!(provenance.artist_urls, work.artist_urls);
        assert_eq!(provenance.source_url, work.source_url);
        assert_eq!(provenance.version, work.version);
        assert_eq!(provenance.part_id, source.part_id);
        assert_eq!(provenance.publication.as_ref(), Some(&expected_publication));
        selections.push(PackageSelection {
            category: candidate.category.clone(),
            entity_id: candidate.entity_id.clone(),
            section_key: candidate.section_key.clone(),
            canonical: candidate.canonical.clone(),
            hash: candidate.hash.clone(),
        });
    }
    assert_eq!(selections.len(), work.files.len());

    let export_dir = data_root.join("publication-roundtrip");
    fs::create_dir_all(&export_dir).expect("创建隔离导出目录失败");
    let unique = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .expect("系统时间早于 Unix epoch")
        .as_nanos();
    let destination = export_dir.join(format!("installed-candidate-{unique}.apmod"));
    let app = publication_roundtrip_wry_test_app();
    let exported = package_export_blocking(
        PackageExportArgs {
            destination: destination.to_string_lossy().into_owned(),
            password: "fixture".into(),
            items: selections,
            kdf_profile: Some("compat".into()),
            include_application_state: false,
            max_volume_bytes: PACKAGE_DEFAULT_VOLUME_BYTES,
        },
        app.handle().clone(),
        Arc::new(Mutex::new(())),
    )
    .expect("实际 package_export_blocking 导出失败");
    assert_eq!(exported.files, work.files.len());
    let apmod_path = PathBuf::from(&exported.path);
    assert!(
        apmod_path.starts_with(&data_root),
        "导出的 apmod 必须留在独立数据目录"
    );
    assert!(apmod_path.is_file(), "真实导出没有生成 apmod 分卷");

    let decoded = author_package_files(
        apmod_path.to_str().expect("apmod 路径不是有效 UTF-8"),
        "fixture",
    )
    .expect("作者包接口读回真实导出的 apmod 失败");
    assert_eq!(
        decoded.len(),
        work.files.len(),
        "明确图片附件不能作为 author payload 返回"
    );
    for image in &expected_publication.images {
        let bytes = crate::publication::read_image(image).expect("apmod 明确图片附件不可读");
        assert_eq!(bytes.len() as u64, image.bytes);
        assert_eq!(sha256_bytes(&bytes), image.sha256.to_ascii_lowercase());
    }
    for source in &work.files {
        let matching: Vec<_> = decoded
            .iter()
            .filter(|(meta, _)| {
                meta.canonical == source.canonical && meta.hash.eq_ignore_ascii_case(&source.sha256)
            })
            .collect();
        assert_eq!(matching.len(), 1, "apmod 载荷必须与 signed Work 一一对应");
        let (meta, payload) = matching[0];
        assert_eq!(sha256_bytes(payload), source.sha256.to_ascii_lowercase());
        assert_eq!(meta.source_name, source.source());
        let provenance = meta.provenance.as_ref().expect("apmod 必须保留署名");
        assert_eq!(provenance.part_id, source.part_id);
        assert_eq!(provenance.publication.as_ref(), Some(&expected_publication));
        assert_eq!(provenance.author, work.author);
        assert_eq!(provenance.artist, work.artist);
    }

    println!("APMM_PUBLICATION_APMOD_PATH={}", apmod_path.display());
    println!("APMM_PUBLICATION_EXPECTED_WORK={}", expected_path.display());
}
