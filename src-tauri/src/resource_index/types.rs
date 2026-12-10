//! 独立资料包、更新状态与公共关系查询的 IPC 契约。
//! Modified by OpenAI - 2026-12-10。资料版本与程序版本、用户库版本分别维护。
use serde::{Deserialize, Serialize};
use serde_json::Value;
use ts_rs::TS;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct IndexFile {
    pub path: String,
    pub bytes: u64,
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct IndexManifest {
    pub schema: u32,
    pub revision: String,
    pub sequence: u64,
    pub app_range: String,
    pub capabilities: Vec<String>,
    pub files: Vec<IndexFile>,
    #[serde(default)]
    pub summary: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub struct ResourceIndexUpdate {
    pub revision: String,
    #[ts(type = "number")]
    pub sequence: u64,
    #[ts(type = "number")]
    pub bytes: u64,
    pub sha256: String,
    pub url: String,
    #[serde(default)]
    #[ts(optional)]
    pub summary: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub struct ResourceIndexStatus {
    pub revision: String,
    #[ts(type = "number")]
    pub sequence: u64,
    pub source: String,
    pub resource_count: usize,
    #[ts(optional)]
    #[ts(type = "number")]
    pub last_checked_at: Option<u64>,
    #[ts(optional)]
    pub available_revision: Option<String>,
    #[ts(optional)]
    pub message: Option<String>,
    #[ts(optional)]
    pub update: Option<ResourceIndexUpdate>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub struct ResourceIndexQueryResult {
    pub catalog_revision: String,
    #[ts(optional)]
    pub resource: Option<crate::dto::ResourceRecord>,
    #[ts(type = "unknown[]")]
    pub sources: Vec<Value>,
    #[ts(type = "unknown[]")]
    pub relations: Vec<Value>,
    #[ts(type = "unknown[]")]
    pub sprite_regions: Vec<Value>,
    #[ts(type = "unknown[]")]
    pub layouts: Vec<Value>,
    #[ts(optional, type = "unknown")]
    pub artifact: Option<Value>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct CurrentPointer {
    pub id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CheckReceipt {
    pub checked_at: u64,
    pub update: Option<ResourceIndexUpdate>,
    pub message: Option<String>,
}
