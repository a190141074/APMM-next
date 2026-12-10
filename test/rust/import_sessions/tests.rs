//! 会话转换验证版本准入与逐项事实，避免旧确认或重复请求再次提交。
use super::*;
use crate::*;
use serde_json::json;
fn fixture() -> PathBuf {
    crate::staging::create("import-session-test").unwrap()
}
fn session() -> Session {
    Session {
        schema: 1,
        catalog_revision: None,
        id: "0123456789abcdef01234567".into(),
        queue_id: None,
        revision: 1,
        accepted_revision: None,
        state: "review".into(),
        created_at: 0,
        game_root: String::new(),
        game_identity: String::new(),
        apply: false,
        drop_mode: false,
        items: vec![Item {
            id: "image:a".into(),
            row: json!({"id":"image:a","path":"a.png","hash":"a".repeat(64),"status":"new","meta":{"sourceName":"a.png"}}),
            selected: true,
            phase: "review".into(),
            result: None,
        }],
    }
}
fn decisions() -> Vec<Decision> {
    vec![Decision {
        id: "image:a".into(),
        selected: true,
        target: None,
    }]
}
#[test]
fn stale_review_and_double_commit_are_rejected() {
    let mut value = session();
    assert!(value.review(0, decisions(), false, true).is_err());
    value.review(1, decisions(), false, true).unwrap();
    let revision = value.revision;
    value.begin_commit(revision).unwrap();
    assert!(value.begin_commit(revision).is_err());
    assert!(value.review(revision, decisions(), false, true).is_err());
}
#[test]
fn saving_new_decision_invalidates_old_acceptance_and_completed_items_stay_immutable() {
    let mut value = session();
    value.review(1, decisions(), false, true).unwrap();
    let revision = value.revision;
    value.review(revision, decisions(), true, false).unwrap();
    assert_eq!(value.accepted_revision, None);
    assert!(value.begin_commit(value.revision).is_err());
    value.items[0].phase = "completed".into();
    value.items[0].result = Some(json!({"ok":true}));
    let mut changed = decisions();
    changed[0].target = Some(json!({"temporary":true}));
    assert!(value.review(value.revision, changed, true, true).is_err());
}
#[test]
fn persistent_review_roundtrip_retains_choices_and_excludes_credentials() {
    let root = fixture();
    let store = Store {
        root: root.join("sessions"),
    };
    let mut value = session();
    value.review(1, decisions(), false, false).unwrap();
    store.save(&value).unwrap();
    let recovered = store.load(&value.id).unwrap();
    assert_eq!(recovered.items[0].selected, true);
    assert_eq!(recovered.revision, 2);
    assert_eq!(recovered.accepted_revision, None);
    let raw =
        fs::read_to_string(store.directory(&value.id).unwrap().join("manifest.json")).unwrap();
    for key in ["password", "credential", "decryptionKey"] {
        assert!(!raw.contains(key));
    }
    assert_eq!(store.list().unwrap().0.len(), 1);
}
#[test]
fn session_operation_lock_blocks_another_instance_and_releases_on_drop() {
    let store = Store {
        root: fixture().join("sessions"),
    };
    let guard = store.guard().unwrap();
    assert!(store.guard().is_err());
    drop(guard);
    assert!(store.guard().is_ok());
}
#[test]
fn future_or_broken_session_is_preserved_while_other_sessions_remain_visible() {
    let store = Store {
        root: fixture().join("sessions"),
    };
    let value = session();
    store.save(&value).unwrap();
    let future = "ffffffffffffffffffffffff";
    let directory = store.directory(future).unwrap();
    ensure_dir(&directory).unwrap();
    let raw = br#"{"schema":999}"#;
    fs::write(directory.join("manifest.json"), raw).unwrap();
    let (rows, errors) = store.list().unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(errors.len(), 1);
    assert!(store.load(future).is_err());
    assert_eq!(fs::read(directory.join("manifest.json")).unwrap(), raw);
    assert!(store.directory("../outside").is_err());
}
#[test]
fn failed_validation_does_not_partially_publish_a_review() {
    let mut value = session();
    value.revision = u64::MAX;
    let original = serde_json::to_value(&value).unwrap();
    assert!(value.review(u64::MAX, decisions(), true, true).is_err());
    assert_eq!(serde_json::to_value(&value).unwrap(), original);
    let mut value = session();
    let before = serde_json::to_value(&value).unwrap();
    let mut choices = decisions();
    choices[0].target =
        Some(json!({"heroId":"unrelated","sectionKey":"cursor","canonical":"cursor_up"}));
    assert!(value.review(1, choices, false, true).is_err());
    assert_eq!(serde_json::to_value(&value).unwrap(), before);
}
#[test]
fn changed_source_identity_or_hash_requires_a_new_analysis() {
    let root = fixture();
    let path = root.join("cursor_up.png");
    fs::write(&path, b"original").unwrap();
    let row = json!({"path":path,"hash":sha256_file(&path).unwrap(),"sourceIdentity":crate::directory_files::file_identity(&path).unwrap()});
    assert!(super::commands::validate_source(&row).is_ok());
    fs::write(&path, b"changed").unwrap();
    assert!(super::commands::validate_source(&row).is_err());
    fs::rename(&path, root.join("old-file")).unwrap();
    fs::write(&path, b"original").unwrap();
    assert!(super::commands::validate_source(&row).is_err());
}
#[test]
fn refresh_preserves_item_identity_when_an_image_becomes_unreadable() {
    let root = fixture();
    let path = root.join("cursor_up.png");
    image::RgbaImage::from_pixel(2, 2, image::Rgba([1, 2, 3, 255]))
        .save(&path)
        .unwrap();
    let mut value = session();
    let mut rows =
        crate::image_import::images_inspect(vec![path.to_string_lossy().into_owned()], None)
            .unwrap();
    value.items[0].row = rows.remove(0);
    value.items[0].id = value.items[0].row["id"].as_str().unwrap().into();
    value.accepted_revision = Some(value.revision);
    let id = value.items[0].id.clone();
    fs::write(&path, b"damaged").unwrap();
    assert!(super::commands::refresh(&mut value).unwrap());
    assert_eq!(value.items[0].row["status"], "error");
    assert_eq!(value.items[0].row["id"], id);
    assert_eq!(value.accepted_revision, None);
    let store = Store {
        root: root.join("sessions"),
    };
    store.save(&value).unwrap();
    assert!(store.load(&value.id).is_ok());
}
#[test]
fn library_receipt_reconciles_completed_bytes_without_reapplying_after_restart() {
    let root = fixture();
    let vault = root.join("vault");
    ensure_dir(&vault).unwrap();
    let bytes = b"verified-png-payload";
    let hash = sha256_bytes(bytes);
    fs::write(vault.join("a.png"), bytes).unwrap();
    let parsed = parse_filename("cursor_up.png").unwrap();
    let mut lib = Library::default();
    let resource = get_resource(
        &mut lib,
        &category_of(&parsed.section_key),
        &parsed.hero_id,
        &parsed.section_key,
        &parsed.canonical,
    );
    resource.files.push(FileEntry {
        hash: hash.clone(),
        ext: ".png".into(),
        rel_path: "a.png".into(),
        source_name: "cursor_up.png".into(),
        ..Default::default()
    });
    let mut value = session();
    value.state = "committing".into();
    value.apply = true;
    value.items[0].phase = "committing".into();
    value.items[0].row = json!({"id":"image:a","hash":hash,"status":"new","meta":{"entityId":parsed.hero_id,"sectionKey":parsed.section_key,"canonical":parsed.canonical,"sourceName":"cursor_up.png"}});
    super::execute::reconcile_with(&mut value, &lib, &vault).unwrap();
    assert_eq!(value.items[0].phase, "completed");
    let result = value.items[0].result.as_ref().unwrap();
    assert_eq!(result["ok"], true);
    assert_eq!(result["duplicate"], false);
    assert!(result["applyError"].as_str().is_some());
    let before = serde_json::to_value(&value).unwrap();
    super::execute::reconcile_with(&mut value, &lib, &vault).unwrap();
    assert_eq!(before, serde_json::to_value(&value).unwrap());
    assert!(lib_map(&lib, &category_of(&parsed.section_key))
        .get(&parsed.hero_id)
        .unwrap()
        .sections[&parsed.section_key]
        .resources[&parsed.canonical]
        .active_hash
        .is_none());
}
