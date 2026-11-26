use super::store::ExtensionStore;
use super::types::ExtensionSettingValue::{Bool, Text};
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};

struct Fixture(PathBuf);

impl Fixture {
    fn new() -> Self {
        Self(crate::staging::create("extension-test").unwrap())
    }

    fn store(&self) -> ExtensionStore {
        ExtensionStore::new(self.0.join("data/auxiliary/extensions"))
    }

    fn package(&self, value: &Value) -> PathBuf {
        let path = self.0.join("sample.apmm-plugin.json");
        fs::write(&path, serde_json::to_vec(value).unwrap()).unwrap();
        path
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = crate::staging::remove(&self.0);
    }
}

fn manifest(id: &str) -> Value {
    json!({
        "apiVersion": 1,
        "id": id,
        "name": "示例插件",
        "author": "示例作者",
        "description": "演示独立页面与设置",
        "version": "1.0.0",
        "contributes": {
            "sidebar": [{
                "id": "home", "title": "示例主页", "icon": "puzzle",
                "blocks": [{ "kind": "value", "key": "theme", "label": "配色" }]
            }],
            "settings": [{
                "id": "home", "title": "示例设置",
                "blocks": [
                    { "kind": "select", "key": "theme", "label": "配色", "defaultValue": "light",
                      "options": [{ "value": "light", "label": "浅色" }, { "value": "dark", "label": "深色" }] },
                    { "kind": "toggle", "key": "visible", "label": "可见", "defaultValue": true }
                ]
            }]
        }
    })
}

#[test]
fn invalid_updates_keep_installed_manifest_and_settings() {
    let fixture = Fixture::new();
    let store = fixture.store();
    let id = "org.sample.tools";
    let source = manifest(id);
    store.install(&fixture.package(&source)).unwrap();
    store
        .save_setting(id, "theme", Text("dark".into()))
        .unwrap();

    let mut broken = source.clone();
    broken["version"] = json!("2.0.0");
    broken["contributes"]["sidebar"][0]["blocks"][0]["key"] = json!("missing");
    assert!(store.install(&fixture.package(&broken)).is_err());
    assert_eq!(store.list().unwrap()[0].version, "1.0.0");
    assert_eq!(store.settings(id).unwrap()["theme"], Text("dark".into()));

    let mut update = source;
    update["version"] = json!("2.0.0");
    update["contributes"]["settings"][0]["blocks"][0]["options"] = json!([
        { "value": "light", "label": "浅色" }
    ]);
    store.install(&fixture.package(&update)).unwrap();
    assert_eq!(store.list().unwrap()[0].version, "2.0.0");
    assert_eq!(store.settings(id).unwrap()["theme"], Text("light".into()));
}

#[test]
fn plugins_keep_separate_settings_and_reinstall_restores_values() {
    let fixture = Fixture::new();
    let store = fixture.store();
    let first = "com.example.tools";
    let second = "org.sample.tools";
    for id in [second, first] {
        store.install(&fixture.package(&manifest(id))).unwrap();
    }
    assert_eq!(
        store
            .list()
            .unwrap()
            .iter()
            .map(|manifest| manifest.id.as_str())
            .collect::<Vec<_>>(),
        [first, second]
    );
    store.save_setting(first, "visible", Bool(false)).unwrap();
    assert!(store.save_setting(first, "missing", Bool(true)).is_err());
    assert!(store
        .save_setting(first, "visible", Text("false".into()))
        .is_err());
    assert!(store
        .save_setting(second, "theme", Text("unknown".into()))
        .is_err());
    assert_eq!(
        fixture.store().settings(first).unwrap()["visible"],
        Bool(false)
    );
    assert_eq!(
        fixture.store().settings(second).unwrap()["visible"],
        Bool(true)
    );

    store.uninstall(first).unwrap();
    assert_eq!(store.list().unwrap()[0].id, second);
    assert!(store.settings(first).is_err());
    assert!(store.save_setting(first, "visible", Bool(true)).is_err());
    store.install(&fixture.package(&manifest(first))).unwrap();
    assert_eq!(
        fixture.store().settings(first).unwrap()["visible"],
        Bool(false)
    );
}

#[test]
fn corrupt_settings_fall_back_to_defaults_and_are_repaired_by_save() {
    let fixture = Fixture::new();
    let store = fixture.store();
    let id = "org.sample.tools";
    store.install(&fixture.package(&manifest(id))).unwrap();
    store
        .save_setting(id, "theme", Text("dark".into()))
        .unwrap();

    let settings_path = fixture
        .0
        .join("data/auxiliary/extensions/settings")
        .join(format!("{id}.json"));
    fs::write(&settings_path, b"{ invalid json").unwrap();

    let recovered = store.settings(id).unwrap();
    assert_eq!(recovered["theme"], Text("light".into()));
    assert_eq!(recovered["visible"], Bool(true));

    let saved = store
        .save_setting(id, "theme", Text("dark".into()))
        .unwrap();
    assert_eq!(saved["theme"], Text("dark".into()));
    let persisted: Value = serde_json::from_slice(&fs::read(settings_path).unwrap()).unwrap();
    assert_eq!(persisted, json!({ "theme": "dark" }));
}

#[test]
fn invalid_identity_and_active_content_never_enter_inventory() {
    let fixture = Fixture::new();
    let store = fixture.store();
    for id in [
        "asset-tool",
        "apmm.sample",
        "con.sample",
        "org...sample",
        "../org.sample",
        "org.Upper",
    ] {
        assert!(
            store.install(&fixture.package(&manifest(id))).is_err(),
            "{id}"
        );
        assert!(store.uninstall(id).is_err(), "{id}");
    }
    let mut package = manifest("org.sample.tools");
    package["contributes"]["sidebar"][0]["entrypoint"] = json!("file:///C:/local/app.js");
    assert!(store.install(&fixture.package(&package)).is_err());
    assert!(store.install(Path::new("sample.json")).is_err());
    assert!(store.list().unwrap().is_empty());
}
