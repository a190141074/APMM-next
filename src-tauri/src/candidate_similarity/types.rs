//! 相似查重结果只描述候选，不改变原始资源身份与来源。
//! Modified by OpenAI - 2026-12-09
use crate::management_types::ResourceSlot;
use crate::*;
use ts_rs::TS;
#[derive(Clone, Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub(crate) struct SimilarityCandidate {
    pub id: String,
    pub hash: String,
    pub path: String,
    pub source_name: String,
    pub width: u32,
    pub height: u32,
    #[ts(type = "number")]
    pub bytes: u64,
    pub author: String,
    pub version: String,
    pub similarity: f64,
    pub kind: String,
    pub protected_reasons: Vec<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub(crate) struct SimilarityGroup {
    pub id: String,
    pub slot: ResourceSlot,
    pub similarity: f64,
    pub candidates: Vec<SimilarityCandidate>,
}
#[derive(Clone, Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub(crate) struct SimilarityPage {
    pub scan_id: String,
    pub groups: Vec<SimilarityGroup>,
    pub total_groups: usize,
    pub scanned: usize,
    pub cached: usize,
    pub skipped: Vec<String>,
}
