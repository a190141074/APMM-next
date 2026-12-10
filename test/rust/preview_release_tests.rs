//! 预览发布协议回归；真实包安装只在显式指定的独立数据目录执行。
//! 修改日期：2026-11-28。适配 ZIP 名称解码的借用生命周期。
//! 修改日期：2026-12-03。覆盖预览清单择源与分包版本校验，按被测清单验证安装版本。
//! Modified by OpenAI - 2026-12-10。无预览的新条目不清空旧目录与分包库存。
use crate::*;

#[test]
fn new_catalog_entry_with_preview_false_preserves_existing_preview_inventory() {
    let inventory = |snapshot| {
        tauri::async_runtime::block_on(crate::resource_index::scope(
            std::sync::Arc::new(snapshot),
            async {
                (
                    expected_preview_files(),
                    expected_preview_files_for_bundle("heroes-cards"),
                )
            },
        ))
    };
    let seed = crate::resource_index::catalog::seed();
    let before = inventory(seed.clone());
    assert!(!before.0.is_empty() && !before.1.is_empty());
    let mut data = seed.data;
    let mut row = data
        .resources
        .iter()
        .find(|row| row.canonical == "UT_Hero_Card2_101")
        .unwrap()
        .clone();
    row.entity_id = "997".into();
    row.canonical = "UT_Hero_Card2_997".into();
    row.full_name = row.canonical.clone();
    row.application_slot = row.canonical.clone();
    row.key = format!("card2/{}", row.canonical);
    row.group_key = row.key.clone();
    data.manifest.push(serde_json::json!({"heroId":"997","section":"card2","canonical":row.canonical,"preview":false}));
    data.resources.push(row);
    let next = crate::resource_index::catalog::build("preview-b", 2, data).unwrap();
    assert!(next
        .preview_file("997", "card2", "UT_Hero_Card2_997")
        .is_none());
    let after = inventory(next);
    assert_eq!(after.0.len(), before.0.len());
    assert_eq!(after.1.len(), before.1.len());
    assert_eq!(
        sha256_bytes(&serde_json::to_vec(&after).unwrap()),
        sha256_bytes(&serde_json::to_vec(&before).unwrap())
    );
}

fn preview_manifest_fixture(versions: [&str; 2], top_level: Option<&str>) -> RemotePreviewManifest {
    let mut value = serde_json::json!({
        "schema": 2,
        "bundles": versions.into_iter().zip(["chips", "cards"]).map(|(version, key)| {
            serde_json::json!({
                "key": key, "version": version,
                "bundleUrl": format!("https://github.com/a190141074/AstralPartyModManager-Previews/releases/download/preview-v{version}/{key}.zip"),
                "sha256": "a".repeat(64), "bytes": 1, "files": 1
            })
        }).collect::<Vec<_>>()
    });
    if let Some(version) = top_level {
        value["version"] = version.into();
    }
    serde_json::from_value(value).unwrap()
}

#[test]
fn preview_manifest_newer_bundles_win_when_faster_source_is_stale() {
    let selected = select_preview_manifest(vec![
        (
            "GitHub",
            Duration::from_millis(1),
            validate_preview_manifest(preview_manifest_fixture(["4", "4"], None)).unwrap(),
        ),
        (
            "CNB",
            Duration::from_millis(20),
            validate_preview_manifest(preview_manifest_fixture(["5", "5"], None)).unwrap(),
        ),
    ])
    .unwrap();
    assert_eq!(selected.0, "CNB");
    assert_eq!(selected.2.bundles[0].version, "5");
}

#[test]
fn preview_manifest_bundle_versions_override_stale_top_level_version() {
    let selected = select_preview_manifest(vec![
        (
            "GitHub",
            Duration::from_millis(1),
            validate_preview_manifest(preview_manifest_fixture(["4", "4"], Some("99"))).unwrap(),
        ),
        (
            "CNB",
            Duration::from_millis(20),
            validate_preview_manifest(preview_manifest_fixture(["5", "5"], Some("1"))).unwrap(),
        ),
    ])
    .unwrap();
    assert_eq!(selected.0, "CNB");
}

#[test]
fn preview_manifest_equal_bundle_versions_keep_the_faster_source() {
    let selected = select_preview_manifest(vec![
        (
            "CNB",
            Duration::from_millis(20),
            validate_preview_manifest(preview_manifest_fixture(["5", "5"], None)).unwrap(),
        ),
        (
            "GitHub",
            Duration::from_millis(1),
            validate_preview_manifest(preview_manifest_fixture(["5", "5"], None)).unwrap(),
        ),
    ])
    .unwrap();
    assert_eq!(selected.0, "GitHub");
}

#[test]
fn preview_manifest_rejects_inconsistent_bundle_versions() {
    assert!(validate_preview_manifest(preview_manifest_fixture(["5", "4"], None)).is_err());
}

#[test]
fn preview_manifest_rejects_empty_bundle_versions() {
    assert!(validate_preview_manifest(preview_manifest_fixture(["", ""], None)).is_err());
}

#[test]
fn preview_manifest_rejects_non_numeric_bundle_versions() {
    assert!(validate_preview_manifest(preview_manifest_fixture(["new", "new"], None)).is_err());
}

#[test]
fn preview_manifest_schema_one_keeps_the_legacy_top_level_version() {
    let manifest: RemotePreviewManifest = serde_json::from_value(serde_json::json!({
        "schema": 1, "version": "4", "sha256": "a".repeat(64), "bytes": 1, "files": 1,
        "bundleUrl": "https://github.com/a190141074/AstralPartyModManager-Previews/releases/download/preview-v4/legacy.zip"
    })).unwrap();
    let manifest = validate_preview_manifest(manifest).unwrap();
    assert_eq!(manifest.version, "4");
    assert_eq!(manifest.bundles.len(), 1);
    assert_eq!(manifest.bundles[0].key, "all");
    assert_eq!(manifest.bundles[0].version, "4");
}

#[test]
fn preview_versioned_cnb_path_is_not_flattened_or_proxied() {
    let cfg = cnb_preview_config();
    assert!(PREVIEW_MANIFEST_URL.ends_with(&format!("/{}", cfg.manifest_path)));
    let url = format!(
        "{}bundles/preview-v4/APMM-previews-chips-4.zip",
        cfg.raw_prefix
    );
    assert_eq!(cnb_preview_bundle_url(&url).as_deref(), Some(url.as_str()));
    let sources = preview_bundle_sources(&url);
    assert_eq!(sources.len(), 1);
    assert_eq!(sources[0].url, url);
    assert_eq!(sources[0].kind, SourceKind::Cnb);
}

#[test]
fn preview_catalog_covers_every_workspace_resource() {
    let actual: HashSet<_> = expected_preview_files().into_iter().collect();
    let expected: HashSet<_> = workspace_catalog::entries()
        .iter()
        .map(|entry| format!("{}.webp", entry["canonical"].as_str().unwrap()))
        .collect();
    assert_eq!(actual, expected);
}

#[test]
fn preview_groups_cover_the_embedded_catalog_exactly_once() {
    let expected: HashSet<_> = expected_preview_files().into_iter().collect();
    let mut actual = HashSet::new();
    for key in preview_bundle_keys() {
        let group = expected_preview_files_for_bundle(key);
        assert!(!group.is_empty(), "{key}");
        for file in group {
            assert!(actual.insert(file));
        }
    }
    assert_eq!(actual, expected);
    assert!(actual.contains("cursor_up.webp"));
    assert!(actual.contains("UT_Relic_50075_1.webp"));
}

#[test]
fn preview_same_version_repairs_missing_files_without_downgrade() {
    let local = PreviewBundleStatus {
        key: "heroes".into(),
        local_version: Some("4".into()),
        cached_files: 1371,
        expected_files: 1710,
        missing_files: 339,
        state: "partial".into(),
    };
    assert!(preview_needs_update(Some(&local), "4"));
    assert!(preview_needs_update(Some(&local), "5"));
    assert!(!preview_needs_update(Some(&local), "3"));
    assert!(!preview_needs_update(
        Some(&PreviewBundleStatus {
            missing_files: 0,
            ..local
        }),
        "4"
    ));
}

/// 按独立保存的旧客户端白名单检查兼容包，不读取当前分类规则。
fn assert_compat_preview_files(
    root: &Path,
    manifest_name: &str,
    expected: &HashMap<String, HashSet<String>>,
) {
    let manifest: RemotePreviewManifest =
        serde_json::from_slice(&fs::read(root.join(manifest_name)).unwrap()).unwrap();
    let manifest = validate_preview_manifest(manifest).unwrap();
    let actual_keys: HashSet<_> = manifest.bundles.iter().map(|bundle| &bundle.key).collect();
    let expected_keys: HashSet<_> = expected.keys().collect();
    assert_eq!(actual_keys, expected_keys);
    let cfg = cnb_preview_config();
    for bundle in &manifest.bundles {
        let local_url = cnb_preview_bundle_url(&bundle.bundle_url).unwrap();
        let relative = local_url.strip_prefix(&cfg.raw_prefix).unwrap();
        let bytes = fs::read(root.join(relative)).unwrap();
        assert_eq!(sha256_bytes(&bytes), bundle.sha256);
        assert_eq!(bytes.len() as u64, bundle.bytes);
        let mut archive = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
        let mut actual = HashSet::new();
        for index in 0..archive.len() {
            let entry = archive.by_index(index).unwrap();
            let full_name = entry.name().unwrap();
            let name = full_name.strip_prefix("previews/").unwrap();
            assert!(!name.contains('/') && !name.contains('\\'));
            assert!(actual.insert(name.to_string()));
        }
        assert_eq!(actual.len(), bundle.files);
        assert_eq!(&actual, expected.get(&bundle.key).unwrap());
    }
}

#[test]
#[ignore = "需要三代预览包、独立白名单与全新的 ASTRAL_DEV_DATA_DIR。"]
fn preview_release_artifacts_install_with_real_protocol() {
    let root = PathBuf::from(std::env::var("APMM_PREVIEW_PUBLIC").unwrap());
    let isolated = PathBuf::from(std::env::var("ASTRAL_DEV_DATA_DIR").unwrap());
    assert_eq!(data_dir(), isolated);
    assert!(!preview_cache_dir().exists(), "真实包测试要求空白预览目录");
    let cfg = cnb_preview_config();
    let modern: RemotePreviewManifest =
        serde_json::from_slice(&fs::read(root.join(&cfg.manifest_path)).unwrap()).unwrap();
    let modern = validate_preview_manifest(modern).unwrap();
    assert_eq!(modern.bundles.len(), preview_bundle_keys().len());
    for bundle in &modern.bundles {
        let relative = bundle.bundle_url.strip_prefix(&cfg.raw_prefix).unwrap();
        let bytes = fs::read(root.join(relative)).unwrap();
        assert_eq!(bytes.len() as u64, bundle.bytes);
        install_preview_bundle_section(&bytes, &remote_as_bundle(bundle), None).unwrap();
    }
    let status = preview_cache_status();
    assert_eq!(status.missing_files, 0);
    assert_eq!(status.cached_files, expected_preview_files().len());
    for remote in &modern.bundles {
        let local = status
            .bundles
            .iter()
            .find(|local| local.key == remote.key)
            .unwrap();
        assert_eq!(
            local.local_version.as_deref(),
            Some(remote.version.as_str())
        );
    }
    // v4 完整分包仍按该版内嵌目录与分组核验，不能扩大到当前新增资源。
    let v4_catalog: Vec<serde_json::Value> = serde_json::from_slice(
        &fs::read(std::env::var("APMM_V4_PREVIEW_CATALOG").unwrap()).unwrap(),
    )
    .unwrap();
    let v4_groups: Vec<serde_json::Value> = serde_json::from_slice(
        &fs::read(std::env::var("APMM_V4_PREVIEW_GROUPS").unwrap()).unwrap(),
    )
    .unwrap();
    let v4_expected: HashMap<String, HashSet<String>> = v4_groups
        .iter()
        .map(|group| {
            let sections = group["sections"].as_array().unwrap();
            let files = v4_catalog
                .iter()
                .filter(|entry| {
                    entry.get("preview").is_none() && sections.contains(&entry["section"])
                })
                .map(|entry| entry["previewFile"].as_str().unwrap().to_string())
                .collect();
            (group["key"].as_str().unwrap().to_string(), files)
        })
        .collect();
    assert_compat_preview_files(&root, "preview-manifest-v4.json", &v4_expected);
    // 更早客户端按核验过的历史包保存固定名单，不用新版分类反推归属。
    let legacy_expected: HashMap<String, HashSet<String>> = serde_json::from_slice(
        &fs::read(std::env::var("APMM_LEGACY_PREVIEW_GROUPS").unwrap()).unwrap(),
    )
    .unwrap();
    assert_compat_preview_files(&root, "preview-manifest.json", &legacy_expected);
    assert_eq!(preview_cache_status().missing_files, 0);
}
