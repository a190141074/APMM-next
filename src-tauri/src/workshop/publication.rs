//! 签名作品资料与受控图片清单；附件从不进入归档载荷或安装槽位。
use super::*;
use crate::publication::{PublicationImage, PublicationInfo};

pub(super) fn info(work: &Work) -> PublicationInfo {
    PublicationInfo {
        title: work.title.clone(),
        description: work.description.clone(),
        readme: work.readme.clone(),
        parts: work.parts.clone(),
        images: work
            .images
            .iter()
            .map(|image| PublicationImage {
                name: image.source().to_string(),
                sha256: image.sha256.clone(),
                bytes: image.bytes,
            })
            .collect(),
    }
}

pub(super) fn image_names(work: &Work) -> Vec<&str> {
    (!work.cover.is_empty())
        .then_some(work.cover.as_str())
        .into_iter()
        .chain(work.previews.iter().map(String::as_str))
        .collect()
}

pub(super) fn validate(work: &Work) -> Result<(), String> {
    crate::publication::validate_info(&info(work))?;
    for file in &work.files {
        crate::publication::validate_part_id(&file.part_id, &work.parts)?;
    }
    let expected = image_names(work);
    for name in &expected {
        if !catalog::safe_name(name) || !catalog::safe_source(name) {
            return Err("作品封面与附图名称无效".into());
        }
    }
    // 空清单兼容旧签名目录，读取时仍只允许封面与附图的受控路径。
    if !work.images.is_empty() {
        if work
            .images
            .iter()
            .map(|image| image.name.as_str())
            .collect::<Vec<_>>()
            != expected
        {
            return Err("作品图片清单与封面、附图不一致".into());
        }
        let mut image_metadata: std::collections::HashMap<String, (&str, u64)> =
            std::collections::HashMap::new();
        for image in &work.images {
            if !image.canonical.is_empty()
                || !image.part_id.is_empty()
                || work
                    .files
                    .iter()
                    .any(|file| file.name.eq_ignore_ascii_case(&image.name))
            {
                return Err("作品图片附件不能兼作载荷或归属子包".into());
            }
            let key = image.name.to_lowercase();
            if let Some((sha256, bytes)) = image_metadata.get(&key) {
                if *bytes != image.bytes || !sha256.eq_ignore_ascii_case(&image.sha256) {
                    return Err("重复作品图片路径的摘要或大小不一致".into());
                }
            } else {
                image_metadata.insert(key, (image.sha256.as_str(), image.bytes));
            }
        }
    }
    Ok(())
}

pub(super) fn validate_image_bytes(work: &Work, name: &str, bytes: &[u8]) -> Result<(), String> {
    if !image_names(work).contains(&name) || bytes.len() > 2 * 1024 * 1024 {
        return Err("图片不在作品清单中或超过大小限制".into());
    }
    validate_png(bytes)?;
    if !work.images.is_empty() {
        let image = work
            .images
            .iter()
            .find(|image| image.name == name)
            .ok_or("图片未声明")?;
        if image.bytes != bytes.len() as u64
            || !image.sha256.eq_ignore_ascii_case(&sha256_bytes(bytes))
        {
            return Err("作品图片摘要或长度不符".into());
        }
    }
    Ok(())
}

/// 缓存命中也复核签名摘要；旧目录没有摘要时保持原有受控读取。
pub(super) fn read_image(base: &str, work: &Work, name: &str) -> Result<Vec<u8>, String> {
    if !image_names(work).contains(&name) || !catalog::safe_name(name) {
        return Err("图片不在作品清单中".into());
    }
    let cache = data_dir().join("cache/workshop");
    ensure_dir(&cache).map_err(|e| e.to_string())?;
    let key = sha256_bytes(format!("{base}/{name}:{}", work.revision).as_bytes());
    let path = cache.join(format!("{key}.png"));
    if fs::metadata(&path).is_ok_and(|meta| meta.len() <= 2 * 1024 * 1024) {
        if let Ok(bytes) = fs::read(&path) {
            if validate_image_bytes(work, name, &bytes).is_ok() {
                return Ok(bytes);
            }
        }
    }
    let bytes = catalog::read_http(&format!("{base}/{name}"), 2 * 1024 * 1024)?;
    validate_image_bytes(work, name, &bytes)?;
    let pending = cache.join(format!("{key}-{}.pending", uuid::Uuid::new_v4()));
    fs::write(&pending, &bytes).map_err(|e| e.to_string())?;
    if let Err(error) = fs::rename(&pending, &path) {
        let _ = fs::remove_file(&pending);
        if !path.exists() {
            return Err(error.to_string());
        }
    }
    Ok(bytes)
}

pub(super) fn prepare(base: &str, work: &Work) -> Result<PublicationInfo, String> {
    validate(work)?;
    let mut publication = info(work);
    publication.images.clear();
    for (index, name) in image_names(work).into_iter().enumerate() {
        let bytes = read_image(base, work, name)?;
        let source_name = work.images.get(index).map(WorkFile::source).unwrap_or(name);
        publication
            .images
            .push(crate::publication::put_image(&bytes, source_name)?);
    }
    crate::publication::validate_info(&publication)?;
    Ok(publication)
}

pub(super) fn candidate(
    work: &Work,
    file: &WorkFile,
    publication: &PublicationInfo,
) -> Result<crate::management_types::CandidateInfo, String> {
    let provenance = crate::management_types::Provenance {
        author: work.author.clone(),
        artist: work.artist.clone(),
        author_urls: work.author_urls.clone(),
        artist_urls: work.artist_urls.clone(),
        source_url: work.source_url.clone(),
        version: work.version.clone(),
        publication: Some(publication.clone()),
        part_id: file.part_id.clone(),
    };
    crate::publication::validate_provenance(&provenance)?;
    Ok(crate::management_types::CandidateInfo {
        provenance,
        note: String::new(),
    })
}
