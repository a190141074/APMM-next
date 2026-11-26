//! 可分享作品资料的同源契约；图片仅以内容摘要引用，永不作为游戏载荷推断。
use serde::{Deserialize, Serialize};
use ts_rs::TS;

pub(crate) mod assets;
pub(crate) use assets::{put_image, read_image};

pub(crate) const MAX_README_BYTES: usize = 32 * 1024;
pub(crate) const MAX_IMAGE_BYTES: u64 = 2 * 1024 * 1024;
pub(crate) const MAX_PUBLICATION_BYTES: usize = 256 * 1024;

#[derive(Debug, Clone, Default, Serialize, Deserialize, TS, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub struct PublicationPart {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub parent_id: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, TS, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub struct PublicationImage {
    pub name: String,
    pub sha256: String,
    #[ts(type = "number")]
    pub bytes: u64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, TS, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub struct PublicationInfo {
    #[serde(default)]
    pub title: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub readme: String,
    #[serde(default)]
    pub parts: Vec<PublicationPart>,
    #[serde(default)]
    pub images: Vec<PublicationImage>,
}

pub(crate) fn valid_hash(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|b| b.is_ascii_hexdigit())
}

pub(crate) fn validate_parts(parts: &[PublicationPart]) -> Result<(), String> {
    if parts.len() > 32 {
        return Err("最多支持 32 个子包".into());
    }
    let mut ids = std::collections::HashSet::new();
    for part in parts {
        if part.id.is_empty()
            || part.id.len() > 64
            || !part
                .id
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
            || !ids.insert(part.id.as_str())
            || part.title.trim().is_empty()
            || part.title.chars().count() > 120
            || part.description.len() > 2048
        {
            return Err("子包编号、标题或说明无效，编号不能重复".into());
        }
    }
    for part in parts {
        let mut current = part;
        let mut visited = std::collections::HashSet::new();
        while !current.parent_id.is_empty() {
            if !visited.insert(current.id.as_str()) {
                return Err("子包层级不能形成循环".into());
            }
            current = parts
                .iter()
                .find(|p| p.id == current.parent_id)
                .ok_or("子包的上级不存在")?;
        }
    }
    Ok(())
}

pub(crate) fn validate_part_id(part_id: &str, parts: &[PublicationPart]) -> Result<(), String> {
    if !part_id.is_empty() && !parts.iter().any(|part| part.id == part_id) {
        return Err("资源所归属的子包不存在".into());
    }
    Ok(())
}

pub(crate) fn validate_image(image: &PublicationImage) -> Result<(), String> {
    if !crate::workshop::safe_source(&image.name)
        || !valid_hash(&image.sha256)
        || image.bytes == 0
        || image.bytes > MAX_IMAGE_BYTES
    {
        return Err("作品预览图清单无效".into());
    }
    Ok(())
}

pub(crate) fn validate_info(info: &PublicationInfo) -> Result<(), String> {
    if info.title.chars().count() > 120
        || info.description.chars().count() > 10_000
        || info.readme.len() > MAX_README_BYTES
        || info.images.len() > 7
        || serde_json::to_vec(info)
            .map_err(|_| "作品资料编码失败")?
            .len()
            > MAX_PUBLICATION_BYTES
    {
        return Err("作品标题、说明或预览图数量超过上限".into());
    }
    validate_parts(&info.parts)?;
    for image in &info.images {
        validate_image(image)?;
    }
    Ok(())
}

#[cfg(test)]
#[path = "../../test/rust/publication/tests.rs"]
mod tests;

/// 来源中的作品树与本候选归属是一组不可分割的信息，不接受悬空子包。
pub(crate) fn validate_provenance(
    value: &crate::management_types::Provenance,
) -> Result<(), String> {
    match &value.publication {
        Some(info) => {
            validate_info(info)?;
            validate_part_id(&value.part_id, &info.parts)
        }
        None if value.part_id.is_empty() => Ok(()),
        None => Err("没有作品资料时不能设置子包归属".into()),
    }
}
