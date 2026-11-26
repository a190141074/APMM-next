//! 作者流程只写草稿区；资源库与游戏目录由独立的安装流程负责。
use crate::*;
pub(crate) mod cover;
pub(crate) mod credentials;
pub(crate) mod offline;
mod publication;
pub(crate) mod remote;
pub(crate) mod snapshot;
pub(crate) mod sources;
pub(crate) mod store;
mod types;
pub(crate) use remote::upload;
use store::*;
use types::SubmissionSnapshot;
pub(crate) use types::*;
#[cfg(test)]
#[path = "../../test/rust/author/cover_tests.rs"]
mod cover_tests;
#[cfg(test)]
#[path = "../../test/rust/author/tests.rs"]
mod tests;

#[cfg(test)]
#[path = "../../test/rust/author/publication_tests.rs"]
mod publication_tests;
#[cfg(test)]
#[path = "../../test/rust/author/publication_roundtrip_tests.rs"]
mod publication_roundtrip_tests;

pub(super) fn checked_id(id: &str) -> Result<(), String> {
    uuid::Uuid::parse_str(id)
        .map(|_| ())
        .map_err(|_| "作者记录编号无效".into())
}
