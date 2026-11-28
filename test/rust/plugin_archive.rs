use super::*;
use ed25519_dalek::{Signer, SigningKey};
use serde_json::json;
use std::io::Write;
use zip::write::SimpleFileOptions;

fn signed_manifest(id: &str) -> (Vec<u8>, String, SigningKey, Vec<(String, Vec<u8>)>) {
    let key = SigningKey::from_bytes(&[17u8; 32]);
    let payload = if id == "asset-tool" {
        vec![("apmm-asset-tool.exe".to_string(), b"exe".to_vec())]
    } else if id == "ui-preview" {
        vec![
            ("viewer/index.html".to_string(), b"<html></html>".to_vec()),
            ("preview-index.json".to_string(), b"{}".to_vec()),
        ]
    } else {
        Vec::new()
    };
    let files: Vec<_> = payload
        .iter()
        .map(|(path, bytes)| {
            json!({
                "path": path,
                "bytes": bytes.len(),
                "sha256": crate::sha256_bytes(bytes)
            })
        })
        .collect();
    let entrypoint = if id == "asset-tool" {
        "apmm-asset-tool.exe"
    } else if id == "ui-preview" {
        "viewer/index.html"
    } else {
        "unknown"
    };
    let value = json!({
        "schema": 1,
        "id": id,
        "version": "1.2.3",
        "appRange": ">=0.4.0, <0.5.0",
        "protocol": 1,
        "platform": "windows-x86_64",
        "entrypoint": entrypoint,
        "files": files
    });
    let raw = serde_json::to_vec(&value).unwrap();
    let signature = key.sign(&raw).to_bytes();
    let signature_hex = signature.iter().map(|byte| format!("{byte:02x}")).collect();
    (raw, signature_hex, key, payload)
}

fn write_archive(
    root: &Path,
    id: &str,
    extra_file: bool,
    invalid_signature: bool,
) -> (PathBuf, SigningKey) {
    let (raw, signature, key, payload) = signed_manifest(id);
    let path = root.join(format!("{id}.zip"));
    let file = fs::File::create(&path).unwrap();
    let mut archive = zip::ZipWriter::new(file);
    let options = SimpleFileOptions::default();
    archive.start_file("plugin.json", options).unwrap();
    archive.write_all(&raw).unwrap();
    archive.start_file("plugin.sig", options).unwrap();
    let signature = if invalid_signature {
        "00".repeat(64)
    } else {
        signature
    };
    archive.write_all(signature.as_bytes()).unwrap();
    for (name, bytes) in payload {
        archive.start_file(name, options).unwrap();
        archive.write_all(&bytes).unwrap();
    }
    if extra_file {
        archive.start_file("extra.txt", options).unwrap();
        archive.write_all(b"extra").unwrap();
    }
    archive.finish().unwrap();
    (path, key)
}

#[test]
fn recognizes_only_the_two_supported_signed_plugin_manifests() {
    for id in ["asset-tool", "ui-preview"] {
        let (raw, signature, key, _) = signed_manifest(id);
        let identity =
            verify_manifest_identity(&raw, &signature, &key.verifying_key().to_bytes()).unwrap();
        assert_eq!(identity.id, id);
        assert_eq!(identity.version, "1.2.3");
    }
}

#[test]
fn rejects_bad_signatures_and_unknown_plugin_ids() {
    let (raw, _, key, _) = signed_manifest("asset-tool");
    assert!(
        verify_manifest_identity(&raw, &"00".repeat(64), &key.verifying_key().to_bytes()).is_err()
    );

    let (raw, signature, key, _) = signed_manifest("third-party");
    assert!(verify_manifest_identity(&raw, &signature, &key.verifying_key().to_bytes()).is_err());
}

#[test]
fn inspects_both_supported_signed_archives_and_rejects_unlisted_files() {
    let root = crate::staging::create("plugin-archive-test").unwrap();
    for id in ["asset-tool", "ui-preview"] {
        let (path, key) = write_archive(&root, id, false, false);
        let identity =
            inspect_plugin_archive_with_key(&path, &key.verifying_key().to_bytes()).unwrap();
        assert_eq!(identity.id, id);
        assert_eq!(identity.version, "1.2.3");
    }
    let (path, key) = write_archive(&root, "ui-preview", true, false);
    assert!(inspect_plugin_archive_with_key(&path, &key.verifying_key().to_bytes()).is_err());
    let (path, key) = write_archive(&root, "asset-tool", false, true);
    assert!(inspect_plugin_archive_with_key(&path, &key.verifying_key().to_bytes()).is_err());
    crate::staging::remove(root).unwrap();
}
