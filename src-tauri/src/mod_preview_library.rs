//! 用途：只读投影库中与来源追踪有关的字段，不运行迁移或账号逻辑。
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;

#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub(crate) struct PreviewLibrary {
    pub settings: PreviewSettings,
    pub heroes: HashMap<String, PreviewEntity>,
    pub monsters: HashMap<String, PreviewEntity>,
}
#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub(crate) struct PreviewSettings {
    pub modimg_path: String,
    pub plugin_platform: Option<String>,
}
#[derive(Default, Deserialize, Serialize)]
#[serde(default)]
pub(crate) struct PreviewEntity {
    pub sections: HashMap<String, PreviewSection>,
}
#[derive(Default, Deserialize, Serialize)]
#[serde(default)]
pub(crate) struct PreviewSection {
    pub resources: HashMap<String, PreviewResource>,
}
#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub(crate) struct PreviewResource {
    pub active_hash: Option<String>,
    pub files: Vec<PreviewFile>,
}
#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", default)]
pub(crate) struct PreviewFile {
    pub hash: String,
    pub source_name: String,
    pub rel_path: String,
    pub ext: String,
    pub info: PreviewInfo,
}
#[derive(Default, Deserialize, Serialize)]
#[serde(default)]
pub(crate) struct PreviewInfo {
    pub provenance: Value,
}
