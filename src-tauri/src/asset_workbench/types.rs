//! 图片索引及查询协议；来源字段由插件持久化，宿主只公开受控路径。修改记录：2026-11-26。
//! Modified by OpenAI - 2026-12-10。公共资料修订只附于来源索引，旧格式继续兼容。
use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub struct AssetRecord {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub category: String,
    pub section: String,
    #[serde(default)]
    pub entity_id: Option<String>,
    #[serde(default)]
    pub entity_name: Option<String>,
    #[serde(default)]
    pub resource_key: Option<String>,
    #[serde(default)]
    pub canonical: Option<String>,
    #[serde(default)]
    pub package_name: Option<String>,
    #[serde(default)]
    pub width: Option<u32>,
    #[serde(default)]
    pub height: Option<u32>,
    pub status: String,
    #[serde(default)]
    pub image_path: Option<String>,
    #[serde(default)]
    pub sha256: Option<String>,
    #[serde(default)]
    pub atlas_id: Option<String>,
    #[serde(default)]
    pub diagnostic: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AssetIndex {
    pub schema_version: u32,
    #[serde(default)]
    pub catalog_revision: Option<String>,
    pub catalog_fingerprint: String,
    pub source_version: String,
    pub scanned_at: u64,
    pub resources: Vec<AssetRecord>,
    #[serde(default)]
    pub warnings: Vec<String>,
    #[serde(default)]
    pub coverage: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub struct AssetQuery {
    #[serde(default)]
    pub ids: Vec<String>,
    pub category: Option<String>,
    #[serde(default)]
    pub sections: Vec<String>,
    #[serde(default)]
    pub entity_ids: Vec<String>,
    pub search: Option<String>,
    pub status: Option<String>,
    pub offset: Option<usize>,
    pub limit: Option<usize>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub struct AssetScope {
    pub id: String,
    pub name: String,
    pub query: AssetQuery,
    #[serde(default)]
    pub queries: Option<Vec<AssetQuery>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub struct AssetFacet {
    pub key: String,
    pub label: String,
    pub count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub struct AssetSectionFacet {
    pub key: String,
    pub label: String,
    pub category: String,
    pub count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub struct AssetEntityFacet {
    pub id: String,
    pub name: String,
    pub category: String,
    pub count: usize,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub struct AssetFacets {
    pub categories: Vec<AssetFacet>,
    pub sections: Vec<AssetSectionFacet>,
    pub entities: Vec<AssetEntityFacet>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub struct AssetQueryResult {
    pub items: Vec<AssetRecord>,
    pub total: usize,
    pub catalog_fingerprint: String,
    pub source_version: String,
    #[ts(type = "number")]
    pub scanned_at: u64,
    pub needs_scan: bool,
    pub warnings: Vec<String>,
    pub facets: AssetFacets,
    #[serde(default)]
    #[ts(optional)]
    pub coverage: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub struct AssetResolvedSelection {
    pub ids: Vec<String>,
    pub catalog_fingerprint: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub struct AssetWorkbenchCheck {
    pub supported: bool,
    pub needs_scan: bool,
    pub message: Option<String>,
    pub source_version: Option<String>,
    #[serde(default)]
    #[ts(optional)]
    pub scoped_extraction: Option<bool>,
}
