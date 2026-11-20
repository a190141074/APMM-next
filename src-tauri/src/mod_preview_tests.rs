//! 验证官方、临时候选和实际应用来源均为只读，普通会话不复制官方二进制。
use crate::*;
use crate::{
    mod_preview_cache as cache, mod_preview_session as session, mod_preview_source::PreviewSource,
};
use serde_json::{json, Value};

fn fixture() -> (PathBuf, Value, String) {
    let root = crate::staging::create("mod-preview-source-test").unwrap();
    fs::create_dir(root.join("game")).unwrap();
    fs::create_dir(root.join("vault")).unwrap();
    let mut png = Cursor::new(Vec::new());
    image::RgbaImage::from_pixel(1, 1, image::Rgba([10, 20, 30, 255]))
        .write_to(&mut png, image::ImageFormat::Png)
        .unwrap();
    let hash = crate::sha256_bytes(png.get_ref());
    fs::write(root.join("game/TestSlot.png"), png.get_ref()).unwrap();
    fs::write(root.join("vault/candidate.png"), png.get_ref()).unwrap();
    fs::write(root.join("library.json"), json!({"settings":{"modimgPath":root.join("game")},"heroes":{"hero":{"sections":{"section":{"resources":{
        "TestSlot":{"activeHash":hash,"files":[{"hash":hash,"ext":".png","sourceName":"test.png","relPath":"candidate.png"}]}
    }}}}}}).to_string()).unwrap();
    let scene = json!({"schema":"apmm.ui-scene","schema_version":1,"id":"0123456789abcdef0123","preview_page":"Home",
        "preview_data_version":2,"mod_bindings_version":2,"preview_matching_version":1,
        "preview_slot_manifest":{"TestSlot":{"matchRule":"official-exact-slot","resourceKeys":["image"]}},
        "nodes":[],"resources":{"image":{"path":"assets/official.png","width":1,"height":1,"application_slot":"TestSlot"}},"fonts":{}});
    (root, scene, hash)
}

fn prepare(root: &Path, scene: &Value, source: &PreviewSource) -> Value {
    session::prepare_source_at(
        scene,
        &root.join("0123456789abcdef0123456789abcdef"),
        &root.join("library.json"),
        &json!({"officialSlots":["TestSlot"]}),
        &root.join("sessions"),
        &AtomicBool::new(false),
        source,
    )
    .unwrap()
}

#[test]
fn mod_preview_original_is_offline_and_writes_metadata_only() {
    let (root, scene, _) = fixture();
    let result = prepare(&root, &scene, &PreviewSource::Original);
    let id = result["sessionId"].as_str().unwrap();
    let loaded = cache::read(&root.join("sessions"), id).unwrap();
    assert_eq!(
        loaded["session"]["snapshot"]["sourceKind"],
        "official-local"
    );
    let directory = root.join("sessions").join(id);
    assert!(!directory.join("assets").exists());
    assert!(!directory.join("viewer.html").exists());
    assert!(!directory.join("render.js").exists());
    assert!(loaded["session"]["overrides"]
        .as_object()
        .unwrap()
        .is_empty());
    crate::staging::remove(root).unwrap();
}

#[test]
fn mod_preview_candidate_and_applied_do_not_change_library_or_game() {
    let (root, scene, hash) = fixture();
    let library = fs::read(root.join("library.json")).unwrap();
    let game = fs::read(root.join("game/TestSlot.png")).unwrap();
    for source in [
        PreviewSource::Candidate {
            canonical: "TestSlot".into(),
            hash: hash.clone(),
        },
        PreviewSource::Applied,
    ] {
        let result = prepare(&root, &scene, &source);
        let loaded = cache::read(
            &root.join("sessions"),
            result["sessionId"].as_str().unwrap(),
        )
        .unwrap();
        let row = &loaded["session"]["overrides"]["image"];
        assert_eq!(row["sha256"], hash);
        assert_eq!(fs::read(root.join("library.json")).unwrap(), library);
        assert_eq!(fs::read(root.join("game/TestSlot.png")).unwrap(), game);
        assert!(!Path::new(loaded["basePath"].as_str().unwrap())
            .join("assets")
            .exists());
    }
    crate::staging::remove(root).unwrap();
}

#[test]
fn mod_preview_cancelled_prepare_leaves_no_session() {
    let (root, scene, _) = fixture();
    let result = session::prepare_source_at(
        &scene,
        &root,
        &root.join("library.json"),
        &json!({}),
        &root.join("sessions"),
        &AtomicBool::new(true),
        &PreviewSource::Original,
    );
    assert!(result.is_err());
    assert!(!root.join("sessions").exists());
    crate::staging::remove(root).unwrap();
}
