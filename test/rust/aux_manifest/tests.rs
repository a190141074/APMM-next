use super::*;
#[test]
#[ignore = "需要 APMM_PLUGIN_ZIP 指向本次签名产物"]
fn signed_artifact_roundtrip_rejects_tampering() {
    let zip = PathBuf::from(std::env::var("APMM_PLUGIN_ZIP").expect("请指定独立插件 ZIP"));
    let stage = crate::staging::create("signed-plugin-test").unwrap();
    let manifest = unpack(&zip, &stage, &AtomicBool::new(false)).unwrap();
    validate_files(&stage, &manifest, &AtomicBool::new(false)).unwrap();
    fs::write(stage.join(&manifest.entrypoint), b"tampered executable").unwrap();
    assert!(validate_files(&stage, &manifest, &AtomicBool::new(false)).is_err());
    let raw = fs::read(stage.join("plugin.json")).unwrap();
    let mut corrupted = raw.clone();
    corrupted[0] ^= 1;
    let signature = fs::read_to_string(stage.join("plugin.sig")).unwrap();
    assert!(verify(&corrupted, &signature).is_err());
    crate::staging::remove(stage).unwrap();
}
