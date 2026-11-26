//! 包与恢复会话共用作品资料去重；水合后再进入预览、归属和候选事务。
use super::*;
use crate::publication::{validate_info, validate_provenance, PublicationImage, PublicationInfo};
use std::collections::BTreeMap;

pub(super) type Publications = BTreeMap<String, PublicationInfo>;

pub(super) fn compact<'a>(
    files: impl IntoIterator<Item = &'a mut PackageFileMeta>,
) -> Result<Publications, String> {
    let mut publications = Publications::new();
    for file in files {
        if !file.publication_ref.is_empty() {
            return Err("作品资料引用尚未水合".into());
        }
        if let Some(provenance) = &mut file.provenance {
            validate_provenance(provenance)?;
            if let Some(info) = provenance.publication.take() {
                let id = sha256_bytes(&serde_json::to_vec(&info).map_err(|e| e.to_string())?);
                publications.entry(id.clone()).or_insert(info);
                file.publication_ref = id;
            }
        }
    }
    Ok(publications)
}

pub(super) fn hydrate<'a>(
    files: impl IntoIterator<Item = &'a mut PackageFileMeta>,
    publications: &Publications,
) -> Result<(), String> {
    for (id, info) in publications {
        validate_info(info)?;
        if *id != sha256_bytes(&serde_json::to_vec(info).map_err(|e| e.to_string())?) {
            return Err("作品资料引用与内容不符".into());
        }
    }
    let mut used = HashSet::new();
    for file in files {
        if !file.publication_ref.is_empty() {
            let info = publications
                .get(&file.publication_ref)
                .ok_or("作品资料引用不存在")?;
            let provenance = file.provenance.as_mut().ok_or("作品资料缺少来源记录")?;
            if provenance.publication.is_some() {
                return Err("作品资料不能同时内嵌与引用".into());
            }
            provenance.publication = Some(info.clone());
            used.insert(std::mem::take(&mut file.publication_ref));
        }
        if let Some(provenance) = &file.provenance {
            validate_provenance(provenance)?;
        }
    }
    if used.len() != publications.len() {
        return Err("存在未引用的作品资料".into());
    }
    Ok(())
}

/// 相同图片允许不同展示名，但摘要和字节数必须一致；附件只保存一份。
pub(super) fn images<'a>(
    files: impl IntoIterator<Item = &'a PackageFileMeta>,
) -> Result<BTreeMap<String, PublicationImage>, String> {
    let mut images: BTreeMap<String, PublicationImage> = BTreeMap::new();
    for file in files {
        if let Some(provenance) = &file.provenance {
            validate_provenance(provenance)?;
            if let Some(info) = &provenance.publication {
                for image in &info.images {
                    let hash = image.sha256.to_ascii_lowercase();
                    if let Some(previous) = images.get(&hash) {
                        if previous.bytes != image.bytes {
                            return Err("同摘要图片的大小不一致".into());
                        }
                    } else {
                        images.insert(hash, image.clone());
                    }
                }
            }
        }
    }
    Ok(images)
}
