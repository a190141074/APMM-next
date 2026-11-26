//! 作者资料共用树与归属验证；复用来源必须一致，已有手改字段优先。
use super::*;
use crate::management_types::Provenance;
use crate::publication::{PublicationImage, PublicationInfo};

pub(super) const MAX_SUBMISSION_BYTES: usize = 1024 * 1024;

pub(super) fn info(draft: &AuthorDraft) -> PublicationInfo {
    PublicationInfo {
        title: draft.metadata.title.clone(),
        description: draft.metadata.description.clone(),
        readme: draft.metadata.readme.clone(),
        parts: draft.metadata.parts.clone(),
        images: draft
            .images
            .iter()
            .map(|image| PublicationImage {
                name: image.source_name.clone(),
                sha256: image.sha256.clone(),
                bytes: image.bytes,
            })
            .collect(),
    }
}

pub(super) fn validate(draft: &AuthorDraft) -> Result<(), String> {
    if serde_json::to_vec(&draft.metadata)
        .map_err(|_| "资料无效")?
        .len()
        > 256 * 1024
    {
        return Err("作品资料超过 256 KiB".into());
    }
    crate::publication::validate_info(&info(draft))?;
    crate::workshop::attribution::validate(
        &draft.metadata.author,
        &draft.metadata.artist,
        &draft.metadata.author_urls,
        &draft.metadata.artist_urls,
        &draft.metadata.source_url,
    )?;
    let mut ids = HashSet::new();
    for file in draft.files.iter().chain(&draft.images) {
        checked_id(&file.id)?;
        if !ids.insert(&file.id) {
            return Err("草稿文件不能重复引用".into());
        }
    }
    for file in &draft.files {
        crate::publication::validate_part_id(&file.part_id, &draft.metadata.parts)?;
    }
    for image in &draft.images {
        if !image.canonical.is_empty() || !image.part_id.is_empty() {
            return Err("作品图片附件不能归属载荷槽位或子包".into());
        }
    }
    Ok(())
}

/// 不同来源的非空资料必须一致；不能按遍历顺序静默挑选某套作品资料。
pub(super) fn reuse(draft: &mut AuthorDraft, sources: &[Provenance]) -> Result<(), String> {
    let mut merged = Provenance::default();
    for source in sources {
        crate::publication::validate_provenance(source)?;
        for (target, incoming) in [
            (&mut merged.author, &source.author),
            (&mut merged.artist, &source.artist),
            (&mut merged.source_url, &source.source_url),
            (&mut merged.version, &source.version),
        ] {
            if !target.is_empty() && !incoming.is_empty() && target != incoming {
                return Err("所选资源的署名或版本资料冲突，请分开复用".into());
            }
            if target.is_empty() {
                *target = incoming.clone();
            }
        }
        for (target, incoming) in [
            (&mut merged.author_urls, &source.author_urls),
            (&mut merged.artist_urls, &source.artist_urls),
        ] {
            if !target.is_empty() && !incoming.is_empty() && target != incoming {
                return Err("所选资源的署名链接冲突，请分开复用".into());
            }
            if target.is_empty() {
                *target = incoming.clone();
            }
        }
        if let Some(info) = &source.publication {
            if merged
                .publication
                .as_ref()
                .is_some_and(|previous| previous != info)
            {
                return Err("所选资源来自不同作品资料，请分开复用".into());
            }
            merged.publication = Some(info.clone());
        }
    }
    let meta = &mut draft.metadata;
    for (target, source) in [
        (&mut meta.author, &merged.author),
        (&mut meta.artist, &merged.artist),
        (&mut meta.source_url, &merged.source_url),
        (&mut meta.version, &merged.version),
    ] {
        if target.trim().is_empty() {
            *target = source.clone();
        }
    }
    if meta.author_urls.is_empty() {
        meta.author_urls = merged.author_urls;
    }
    if meta.artist_urls.is_empty() {
        meta.artist_urls = merged.artist_urls;
    }
    if let Some(info) = merged.publication {
        if !meta.parts.is_empty() && !info.parts.is_empty() && meta.parts != info.parts {
            return Err("来源子包树与草稿不同，请使用空白草稿复用".into());
        }
        for (target, source) in [
            (&mut meta.title, &info.title),
            (&mut meta.description, &info.description),
            (&mut meta.readme, &info.readme),
        ] {
            if target.trim().is_empty() {
                *target = source.clone();
            }
        }
        if meta.parts.is_empty() {
            meta.parts = info.parts;
        }
        if draft.images.is_empty() {
            for image in &info.images {
                let bytes = crate::publication::read_image(image)?;
                draft
                    .images
                    .push(sources::file(image.name.clone(), String::new(), &bytes)?);
            }
        }
    }
    validate(draft)
}
