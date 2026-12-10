//! 公共目录投影只能进入受控暂存，结果必须返回同一修订；修改于 2026-12-10。
use super::*;

#[test]
fn snapshot_capability_is_independent_from_old_scoped_support() {
    let old = json!({"workbench":1,"scopedSelection":1,"commands":["scan","extract-selection","prepare-selection","extract-scope"]});
    assert!(supports_scoped(&old));
    assert!(!supports_catalog_snapshot(&old));
    assert!(supports_catalog_snapshot(&json!({"catalogSnapshot":1})));
    assert!(!supports_catalog_snapshot(&json!({"catalogSnapshot":2})));
}

#[test]
fn revision_gate_accepts_only_the_requested_public_snapshot() {
    assert!(
        validate_catalog_revision("catalog-a", &json!({"catalogRevision":"catalog-a"})).is_ok()
    );
    assert!(
        validate_catalog_revision("catalog-a", &json!({"catalogRevision":"catalog-b"})).is_err()
    );
    assert!(validate_catalog_revision("catalog-a", &json!({"status":"ok"})).is_err());
}

#[test]
fn tagged_old_index_cannot_be_reclassified_by_the_current_public_directory() {
    let index: AssetIndex =
        serde_json::from_value(json!({"schemaVersion":1,"catalogFingerprint":"source-a",
        "catalogRevision":"catalog-expired","sourceVersion":"3.3.0","scannedAt":1,"resources":[]}))
        .unwrap();
    assert!(query_index(
        index.clone(),
        AssetQuery::default(),
        &Library::default(),
        Path::new("unused-assets")
    )
    .is_err());
    assert!(resolve_index(index, &[], &[], &Library::default()).is_err());
}

#[test]
fn controlled_snapshot_preserves_metadata_and_releases_its_readonly_file() {
    let projection = json!({"schemaVersion":1,"catalogRevision":"catalog-a","sections":[],
        "resources":[],"sources":[],"relations":[],"spriteRegions":[],"layouts":[]});
    let snapshot = CatalogRequest::create(projection.clone()).unwrap();
    let path = snapshot.path.clone();
    let directory = snapshot.directory.clone();
    assert!(path.starts_with(crate::staging::root()));
    assert!(std::fs::metadata(&path).unwrap().permissions().readonly());
    assert_eq!(
        serde_json::from_slice::<Value>(&std::fs::read(&path).unwrap()).unwrap(),
        projection
    );
    let mut command = Command::new("unused-test-worker");
    snapshot.bind(&mut command);
    assert!(command
        .get_envs()
        .any(|(key, value)| key == "APMM_CATALOG_SNAPSHOT" && value == Some(path.as_os_str())));
    drop(snapshot);
    assert!(!directory.exists());
}
