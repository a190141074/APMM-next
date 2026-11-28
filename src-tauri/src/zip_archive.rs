//! 修改日期：2026-11-28。统一校验 ZIP 两处文件头，在任何业务读取或落盘前拒绝解析差异。
use std::io::{Read, Seek};
use zip::{result::ZipResult, ZipArchive};

/// 打开归档并核对本地文件头与中央目录；调用者仍负责签名、路径、数量和资源预算。
///
/// 此检查核对归档头部与条目布局，不执行解压或创建文件。不能由默认读取选项替代，
/// 因为 zip 的双头一致性检查需要显式启用。
pub(crate) fn open<R: Read + Seek>(reader: R) -> ZipResult<ZipArchive<R>> {
    let mut archive = ZipArchive::new(reader)?;
    archive.validate_header_consistency()?;
    Ok(archive)
}

#[cfg(test)]
#[path = "../../test/rust/zip_archive.rs"]
mod tests;
