use super::*;
#[test]
fn exact_platform_and_installation_kind_are_required() {
    let mut manifest: UpdateManifest = serde_json::from_value(serde_json::json!({
        "schema":2,"version":"0.4.1","assets":[
            {"platform":"win-x86_64","kind":"msi","url":"https://example.test/app.msi","bytes":1,"sha256":"abc"},
            {"platform":"win-x86_64","kind":"portable","url":"https://example.test/app.zip","bytes":1,"sha256":"def"}
        ]
    })).unwrap();
    assert_eq!(
        pick_asset(&manifest, "win-x86_64", "portable")
            .unwrap()
            .kind,
        "portable"
    );
    assert_eq!(
        pick_asset(&manifest, "win-x86_64", "msi").unwrap().kind,
        "msi"
    );
    assert!(pick_asset(&manifest, "linux-x86_64", "portable").is_none());
    assert!(pick_asset(&manifest, "win-x86_64", "legacy-bridge").is_none());
    manifest.assets.push(manifest.assets[0].clone());
    assert!(pick_asset(&manifest, "win-x86_64", "msi").is_none());
    manifest.schema = 1;
    assert!(pick_asset(&manifest, "win-x86_64", "portable").is_none());
}

#[test]
fn legacy_manifest_version_fields_are_accepted() {
    let manifest: UpdateManifest = serde_json::from_str(r#"{"latestVersion":"v0.3.5"}"#).unwrap();
    assert_eq!(manifest.version, "v0.3.5");
    assert_eq!(
        version_cmp(&manifest.version, "0.3.4"),
        std::cmp::Ordering::Greater
    );
}
