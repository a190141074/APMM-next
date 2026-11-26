use super::protocol::*;
use super::*;

fn manifest_value() -> Value {
    json!({"schema":1,"id":"ui-preview","version":"0.1.0","appRange":"*","protocol":1,
        "platform":"windows-x86_64","entrypoint":"viewer/index.html","files":[
            {"path":"viewer/index.html","bytes":1,"sha256":"a".repeat(64)},
            {"path":"preview-index.json","bytes":1,"sha256":"b".repeat(64)}]})
}

#[test]
fn signature_is_verified_before_payload_parsing_and_rejects_tampering() {
    use ed25519_dalek::{Signer, SigningKey};
    let key = SigningKey::from_bytes(&[17u8; 32]);
    let raw = serde_json::to_vec(&manifest_value()).unwrap();
    let signature = key
        .sign(&raw)
        .to_bytes()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect::<String>();
    assert!(verify_manifest_with_key(&raw, &signature, &key.verifying_key().to_bytes()).is_ok());
    let mut changed = raw.clone();
    changed[0] ^= 1;
    assert!(
        verify_manifest_with_key(&changed, &signature, &key.verifying_key().to_bytes()).is_err()
    );
    assert!(
        verify_manifest_with_key(&raw, &"00".repeat(64), &key.verifying_key().to_bytes()).is_err()
    );
}

#[test]
fn manifest_rejects_case_collisions_and_execution_payloads() {
    let mut value = manifest_value();
    value["files"]
        .as_array_mut()
        .unwrap()
        .push(json!({"path":"Viewer/INDEX.html","bytes":1,"sha256":"c".repeat(64)}));
    assert!(validate_manifest(&serde_json::from_value(value).unwrap()).is_err());
    let mut value = manifest_value();
    value["files"]
        .as_array_mut()
        .unwrap()
        .push(json!({"path":"viewer/runtime.exe","bytes":1,"sha256":"c".repeat(64)}));
    assert!(validate_manifest(&serde_json::from_value(value).unwrap()).is_err());
}

#[test]
fn served_files_reject_same_length_tampering_and_budget_overflow() {
    let root = crate::staging::create("preview-signed-file-test").unwrap();
    fs::create_dir(root.join("viewer")).unwrap();
    let spec = PreviewFile {
        path: "viewer/app.js".into(),
        bytes: 4,
        sha256: crate::sha256_bytes(b"safe"),
    };
    fs::write(root.join(&spec.path), b"safe").unwrap();
    assert_eq!(checked_file(&root, &spec, 4).unwrap(), b"safe");
    assert!(checked_file(&root, &spec, 3).is_err());
    fs::write(root.join(&spec.path), b"evil").unwrap();
    assert!(checked_file(&root, &spec, 4).is_err());
    crate::staging::remove(root).unwrap();
}

#[test]
fn windows_scheme_and_dynamic_routes_require_an_installed_plugin() {
    let request = tauri::http::Request::builder().uri("http://apmm-preview.localhost/00000000000000000000000000000000/mod-session/00000000000000000000/0000000000000000000000000000000000000000000000000000000000000000").body(Vec::new()).unwrap();
    assert_eq!(serve(&request).status(), 404);
    let request = tauri::http::Request::builder()
        .uri("http://outside.localhost/00000000000000000000000000000000/viewer/index.html")
        .body(Vec::new())
        .unwrap();
    assert_eq!(serve(&request).status(), 404);
}

#[test]
#[ignore = "需要 APMM_UI_PREVIEW_ZIP 指向本轮已签名产物"]
fn signed_preview_artifact_roundtrip() {
    let archive =
        PathBuf::from(std::env::var("APMM_UI_PREVIEW_ZIP").expect("请指定已签名预览插件 ZIP"));
    let root = crate::staging::create("preview-plugin-artifact-test").unwrap();
    let manifest = unpack_archive(&archive, &root, &AtomicBool::new(false)).unwrap();
    let (pages, _) = index_metadata(&root, &manifest).unwrap();
    assert_eq!(pages, 5);
    assert!(manifest.files.iter().all(|row| crate::downloads::checked(
        &root.join(&row.path),
        row.bytes,
        &row.sha256
    )));
    let raw = fs::read(root.join("plugin.json")).unwrap();
    let mut changed = raw.clone();
    changed[0] ^= 1;
    let signature = fs::read_to_string(root.join("plugin.sig")).unwrap();
    assert!(verify_manifest(&changed, &signature).is_err());
    crate::staging::remove(root).unwrap();
}

#[test]
fn package_paths_reject_traversal_and_platform_separators() {
    assert!(valid_package_path("viewer/index.html"));
    for path in [
        "../outside.js",
        "viewer/../../outside.js",
        "viewer\\index.html",
        "C:/outside.js",
        "/viewer/index.html",
        "viewer//index.html",
    ] {
        assert!(!valid_package_path(path), "accepted unsafe path: {path}");
    }
}

#[test]
fn preview_routes_pin_an_install_and_reject_encoded_traversal() {
    let id = "0123456789abcdef0123456789abcdef";
    assert_eq!(
        parse_request_path(&format!("/{id}/viewer/index.html")),
        Some((id.to_string(), "viewer/index.html".into()))
    );
    assert_eq!(
        parse_request_path(&format!("/{id}/%2e%2e/plugin.json")),
        None
    );
    assert_eq!(parse_request_path("/../viewer/index.html"), None);
    assert_eq!(
        parse_request_path(&format!("/{id}/mod-session/../../secret")),
        None
    );
}

#[test]
fn only_passive_preview_mime_types_are_available() {
    assert_eq!(
        content_type("viewer/index.html", "viewer/index.html", None),
        Some("text/html; charset=utf-8")
    );
    assert_eq!(
        content_type("viewer/app.js", "viewer/index.html", None),
        Some("application/javascript; charset=utf-8")
    );
    let object = format!("objects/{}", "a".repeat(64));
    assert_eq!(
        content_type(&object, "viewer/index.html", Some("image/png")),
        Some("image/png")
    );
    assert_eq!(
        content_type(&object, "viewer/index.html", Some("text/html")),
        None
    );
    assert_eq!(
        content_type("viewer/other.html", "viewer/index.html", None),
        None
    );
    assert_eq!(
        content_type("viewer/plugin.exe", "viewer/index.html", None),
        None
    );
}
