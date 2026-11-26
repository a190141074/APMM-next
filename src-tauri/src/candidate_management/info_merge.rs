//! 仅对候选来源与本机备注执行逐字段三方合并，文件身份不属于本模块。
use crate::management_types::CandidateInfo;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub(crate) enum CandidateInfoField {
    Author,
    AuthorUrls,
    Artist,
    ArtistUrls,
    SourceUrl,
    Version,
    Note,
    Publication,
}

impl CandidateInfoField {
    const ALL: [Self; 8] = [
        Self::Author,
        Self::AuthorUrls,
        Self::Artist,
        Self::ArtistUrls,
        Self::SourceUrl,
        Self::Version,
        Self::Note,
        Self::Publication,
    ];
    fn values(self, info: &CandidateInfo) -> Vec<String> {
        match self {
            Self::Author => vec![info.provenance.author.clone()],
            Self::AuthorUrls => info.provenance.author_urls.clone(),
            Self::Artist => vec![info.provenance.artist.clone()],
            Self::ArtistUrls => info.provenance.artist_urls.clone(),
            Self::SourceUrl => vec![info.provenance.source_url.clone()],
            Self::Version => vec![info.provenance.version.clone()],
            Self::Note => vec![info.note.clone()],
            Self::Publication => vec![serde_json::to_string(&(
                info.provenance.publication.clone(),
                info.provenance.part_id.clone(),
            ))
            .expect("作品资料可以编码")],
        }
    }
    fn set(self, info: &mut CandidateInfo, values: Vec<String>) {
        match self {
            Self::Author => info.provenance.author = values.into_iter().next().unwrap_or_default(),
            Self::AuthorUrls => info.provenance.author_urls = values,
            Self::Artist => info.provenance.artist = values.into_iter().next().unwrap_or_default(),
            Self::ArtistUrls => info.provenance.artist_urls = values,
            Self::SourceUrl => {
                info.provenance.source_url = values.into_iter().next().unwrap_or_default()
            }
            Self::Version => {
                info.provenance.version = values.into_iter().next().unwrap_or_default()
            }
            Self::Note => info.note = values.into_iter().next().unwrap_or_default(),
            Self::Publication => {
                // 子包树与当前归属共同选边，避免并发合并后出现悬空引用。
                let (publication, part_id) =
                    serde_json::from_str(values.first().expect("作品资料字段存在"))
                        .expect("作品资料来自内部编码");
                info.provenance.publication = publication;
                info.provenance.part_id = part_id;
            }
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub(crate) struct CandidateInfoConflict {
    pub field: CandidateInfoField,
    pub current: Vec<String>,
    pub proposed: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub(crate) struct CandidateInfoSaveResult {
    pub saved: bool,
    /// 冲突时是当前库值，成功时是已提交值，供下一次保存绑定新基线。
    pub info: CandidateInfo,
    /// 保留草稿冲突字段，同时纳入未冲突的外部更新，避免选边后覆盖其他字段。
    pub proposed: CandidateInfo,
    pub conflicts: Vec<CandidateInfoConflict>,
}

fn normalized(info: &CandidateInfo) -> CandidateInfo {
    let mut result = info.clone();
    for urls in [
        &mut result.provenance.author_urls,
        &mut result.provenance.artist_urls,
    ] {
        *urls = urls
            .iter()
            .map(|value| value.trim().to_owned())
            .filter(|value| !value.is_empty())
            .collect();
    }
    result.provenance.source_url = result.provenance.source_url.trim().to_owned();
    result
}

/// 逐字段比较打开基线、最新库值和草稿。数组按整个有序字段比较；任何冲突均不部分写入。
pub(crate) fn merge_info(
    base: &CandidateInfo,
    current: &CandidateInfo,
    proposed: &CandidateInfo,
) -> CandidateInfoSaveResult {
    let base = normalized(base);
    let current = normalized(current);
    let proposed = normalized(proposed);
    let mut merged = current.clone();
    let mut conflicts = Vec::new();
    for field in CandidateInfoField::ALL {
        let before = field.values(&base);
        let live = field.values(&current);
        let edited = field.values(&proposed);
        if edited == before || edited == live {
            continue;
        }
        field.set(&mut merged, edited.clone());
        if live != before {
            conflicts.push(CandidateInfoConflict {
                field,
                current: live,
                proposed: edited,
            });
        }
    }
    CandidateInfoSaveResult {
        saved: conflicts.is_empty(),
        info: if conflicts.is_empty() {
            merged.clone()
        } else {
            current
        },
        proposed: merged,
        conflicts,
    }
}

#[cfg(test)]
#[path = "../../../test/rust/candidate_management/info_merge_tests.rs"]
mod tests;
