//! 使用真实 ZIP 和临时 Ed25519 密钥验证资料包，不访问实际安装或游戏。
use super::*;
use ed25519_dalek::{Signer, SigningKey};
use std::io::Write;
use std::path::PathBuf;
use zip::write::SimpleFileOptions;

fn key() -> SigningKey {
    SigningKey::from_bytes(&[41; 32])
}
fn root() -> PathBuf {
    let work = std::env::var_os("APMM_WORK_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("B:/APMM-next-work/index-handoff-20261210"));
    let root = work
        .join("index-tests")
        .join(uuid::Uuid::new_v4().to_string());
    fs::create_dir_all(&root).unwrap();
    root
}
fn data_with(id: &str) -> CatalogData {
    let mut data = catalog::seed().data.clone();
    let mut row = data
        .resources
        .iter()
        .find(|row| row.canonical == "UT_Hero_Card2_101")
        .unwrap()
        .clone();
    row.entity_id = id.into();
    row.entity_name = format!("测试角色 {id}");
    row.canonical = format!("UT_Hero_Card2_{id}");
    row.full_name = row.canonical.clone();
    row.application_slot = row.canonical.clone();
    row.key = format!("card2/{}", row.canonical);
    row.group_key = row.key.clone();
    row.original_url = None;
    data.manifest
        .push(serde_json::json!({"heroId":id,"section":"card2","canonical":row.canonical}));
    data.resources.push(row);
    data
}
fn parts(revision: &str, sequence: u64, data: CatalogData) -> (Vec<u8>, Vec<u8>, Vec<u8>) {
    let raw = serde_json::to_vec(&data).unwrap();
    let manifest = IndexManifest {
        schema: 1,
        revision: revision.into(),
        sequence,
        app_range: ">=0.4.29, <0.5.0".into(),
        capabilities: vec!["catalog:1".into()],
        files: vec![super::super::types::IndexFile {
            path: "catalog.json".into(),
            bytes: raw.len() as u64,
            sha256: crate::sha256_bytes(&raw),
        }],
        summary: None,
    };
    let manifest = serde_json::to_vec(&manifest).unwrap();
    let signature = key()
        .sign(&manifest)
        .to_bytes()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>()
        .into_bytes();
    (manifest, signature, raw)
}
fn verified(revision: &str, sequence: u64, data: CatalogData) -> Verified {
    let (manifest, signature, raw) = parts(revision, sequence, data);
    verify_parts(manifest, signature, raw, &key().verifying_key().to_bytes()).unwrap()
}
fn zip(path: &Path, entries: &[(&str, &[u8])]) {
    let mut zip = zip::ZipWriter::new(fs::File::create(path).unwrap());
    for (name, raw) in entries {
        zip.start_file(*name, SimpleFileOptions::default()).unwrap();
        zip.write_all(raw).unwrap();
    }
    zip.finish().unwrap();
}

#[test]
fn signed_package_verifies_actual_zip_and_rejects_modified_signature_or_content() {
    let root = root();
    let path = root.join("index.zip");
    let (manifest, mut signature, mut raw) = parts("test-1", 1, data_with("987"));
    zip(
        &path,
        &[
            ("index.json", &manifest),
            ("index.sig", &signature),
            ("catalog.json", &raw),
        ],
    );
    assert_eq!(
        prepare_archive(&path, &key().verifying_key().to_bytes())
            .unwrap()
            .snapshot
            .revision,
        "test-1"
    );
    signature[0] = if signature[0] == b'0' { b'1' } else { b'0' };
    assert!(verify_parts(
        manifest.clone(),
        signature.clone(),
        raw.clone(),
        &key().verifying_key().to_bytes()
    )
    .is_err());
    let signature = key()
        .sign(&manifest)
        .to_bytes()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>()
        .into_bytes();
    raw.push(b' ');
    assert!(verify_parts(manifest, signature, raw, &key().verifying_key().to_bytes()).is_err());
}

#[test]
fn zip_extra_or_escape_paths_are_rejected_before_any_install() {
    let root = root();
    let path = root.join("bad.zip");
    let (manifest, signature, raw) = parts("test-1", 1, data_with("987"));
    zip(
        &path,
        &[
            ("index.json", &manifest),
            ("index.sig", &signature),
            ("../catalog.json", &raw),
        ],
    );
    assert!(prepare_archive(&path, &key().verifying_key().to_bytes()).is_err());
    zip(
        &path,
        &[
            ("index.json", &manifest),
            ("index.sig", &signature),
            ("catalog.json", &raw),
            ("worker.exe", b"bad"),
        ],
    );
    assert!(prepare_archive(&path, &key().verifying_key().to_bytes()).is_err());
    assert!(!root.join("current.json").exists());
}

#[test]
fn same_runtime_accepts_two_index_revisions_without_images_or_user_library_writes() {
    let root = root();
    let public = key().verifying_key().to_bytes();
    let cancel = AtomicBool::new(false);
    let seed = catalog::seed();
    fs::write(root.join("library.json"), b"user-state-sentinel").unwrap();
    let (_, first, receipt) = activate_at(
        &root,
        verified("test-1", 1, data_with("987")),
        &seed,
        &public,
        &cancel,
    )
    .unwrap();
    assert_eq!(receipt["revision"], "test-1");
    assert!(first
        .data
        .resources
        .iter()
        .find(|row| row.canonical == "UT_Hero_Card2_987")
        .unwrap()
        .original_url
        .is_none());
    let mut next = data_with("988");
    let extra = first
        .data
        .resources
        .iter()
        .find(|row| row.entity_id == "987")
        .unwrap()
        .clone();
    next.resources.push(extra);
    next.manifest.push(
        serde_json::json!({"heroId":"987","section":"card2","canonical":"UT_Hero_Card2_987"}),
    );
    let (id, second, _) =
        activate_at(&root, verified("test-2", 2, next), &first, &public, &cancel).unwrap();
    assert_eq!(
        read_version(&root, &id, &public).unwrap().snapshot.revision,
        "test-2"
    );
    assert!(second
        .data
        .resources
        .iter()
        .any(|row| row.entity_id == "987"));
    assert!(second
        .data
        .resources
        .iter()
        .any(|row| row.entity_id == "988"));
    assert_eq!(
        fs::read(root.join("library.json")).unwrap(),
        b"user-state-sentinel"
    );
}

#[test]
fn cancellation_and_same_sequence_conflict_keep_current_pointer_unchanged() {
    let root = root();
    let public = key().verifying_key().to_bytes();
    let seed = catalog::seed();
    assert!(activate_at(
        &root,
        verified("test-1", 1, data_with("987")),
        &seed,
        &public,
        &AtomicBool::new(true)
    )
    .is_err());
    assert!(!root.join("current.json").exists());
    let (_, first, _) = activate_at(
        &root,
        verified("test-1", 1, data_with("987")),
        &seed,
        &public,
        &AtomicBool::new(false),
    )
    .unwrap();
    let pointer = fs::read(root.join("current.json")).unwrap();
    assert!(activate_at(
        &root,
        verified("conflict", 1, first.data.clone()),
        &first,
        &public,
        &AtomicBool::new(false)
    )
    .is_err());
    assert_eq!(fs::read(root.join("current.json")).unwrap(), pointer);
}

#[test]
fn same_revision_cannot_be_reused_for_changed_content_with_a_higher_sequence() {
    let root = root();
    let public = key().verifying_key().to_bytes();
    let (_, first, _) = activate_at(
        &root,
        verified("test-1", 1, data_with("987")),
        &catalog::seed(),
        &public,
        &AtomicBool::new(false),
    )
    .unwrap();
    let pointer = fs::read(root.join("current.json")).unwrap();
    let mut next = first.data.clone();
    next.heroes.insert(
        "987".into(),
        crate::catalog::HeroMeta {
            cn: "改名测试".into(),
            ..Default::default()
        },
    );
    assert!(activate_at(
        &root,
        verified("test-1", 2, next),
        &first,
        &public,
        &AtomicBool::new(false)
    )
    .is_err());
    assert_eq!(fs::read(root.join("current.json")).unwrap(), pointer);
}

#[test]
fn task_scope_and_blocking_worker_keep_the_captured_catalog_revision() {
    let snapshot = Arc::new(catalog::build("pin-test", 99, catalog::seed().data).unwrap());
    let revision = tauri::async_runtime::block_on(super::super::scope(snapshot, async {
        super::super::spawn_blocking(|| super::super::current().revision.clone())
            .await
            .unwrap()
    }));
    assert_eq!(revision, "pin-test");
}

#[path = "recovery_tests.rs"]
mod recovery_tests;

#[test]
fn ordinary_update_rejects_old_storage_redirects_and_historical_revision_reuse() {
    let root = root();
    let public = key().verifying_key().to_bytes();
    let cancel = AtomicBool::new(false);
    let (_, first, _) = activate_at(
        &root,
        verified("stable-1", 1, data_with("987")),
        &catalog::seed(),
        &public,
        &cancel,
    )
    .unwrap();
    let pointer = fs::read(root.join("current.json")).unwrap();
    let mut changed = first.data.clone();
    changed
        .sections
        .iter_mut()
        .find(|row| row.key == "card2")
        .unwrap()
        .asset_dir = "other".into();
    assert!(activate_at(
        &root,
        verified("stable-2", 2, changed),
        &first,
        &public,
        &cancel
    )
    .is_err());
    assert_eq!(fs::read(root.join("current.json")).unwrap(), pointer);
    let (_, second, _) = activate_at(
        &root,
        verified("stable-2", 2, first.data.clone()),
        &first,
        &public,
        &cancel,
    )
    .unwrap();
    assert!(activate_at(
        &root,
        verified("stable-1", 3, second.data.clone()),
        &second,
        &public,
        &cancel
    )
    .is_err());
}

#[test]
fn incompatible_historical_data_does_not_prevent_a_new_compatible_update() {
    let root = root();
    let public = key().verifying_key().to_bytes();
    let (raw, _, catalog_raw) = parts("older-app-data", 1, catalog::seed().data);
    let mut manifest: IndexManifest = serde_json::from_slice(&raw).unwrap();
    manifest.app_range = "=0.4.28".into();
    let manifest_raw = serde_json::to_vec(&manifest).unwrap();
    let id = format!("1-{}", &crate::sha256_bytes(&manifest_raw)[..32]);
    let directory = root.join("versions").join(id);
    fs::create_dir_all(&directory).unwrap();
    fs::write(directory.join("index.json"), &manifest_raw).unwrap();
    fs::write(
        directory.join("index.sig"),
        key()
            .sign(&manifest_raw)
            .to_bytes()
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect::<String>(),
    )
    .unwrap();
    fs::write(directory.join("catalog.json"), catalog_raw).unwrap();
    assert!(activate_at(
        &root,
        verified("current-app-data", 2, catalog::seed().data),
        &catalog::seed(),
        &public,
        &AtomicBool::new(false)
    )
    .is_ok());
    assert!(activate_at(
        &root,
        verified("older-app-data", 3, catalog::seed().data),
        &catalog::seed(),
        &public,
        &AtomicBool::new(false)
    )
    .is_err());
}

#[test]
fn signed_remote_descriptor_rejects_untrusted_archive_targets() {
    let mut release = serde_json::json!({"schema":1,"update":{"revision":"test-1","sequence":1,"bytes":12,"sha256":"a".repeat(64),"url":"https://github.com/a190141074/APMM-next/releases/download/index-test/core.zip"}});
    let sign = |raw: &[u8]| {
        key()
            .sign(raw)
            .to_bytes()
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect::<String>()
            .into_bytes()
    };
    let raw = serde_json::to_vec(&release).unwrap();
    assert!(super::super::remote::verified_release(
        &raw,
        &sign(&raw),
        &key().verifying_key().to_bytes()
    )
    .is_ok());
    release["update"]["url"] = serde_json::json!("https://example.invalid/worker.zip");
    let raw = serde_json::to_vec(&release).unwrap();
    assert!(super::super::remote::verified_release(
        &raw,
        &sign(&raw),
        &key().verifying_key().to_bytes()
    )
    .is_err());
}
