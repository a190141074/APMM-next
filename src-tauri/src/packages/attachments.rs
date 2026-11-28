//! 附件与游戏载荷分离；所有版本共用清单、路径、大小和摘要验证。
//! 修改日期：2026-11-28。适配 ZIP 名称解码结果，保留附件身份与路径规则。
use super::*;
use crate::publication::{PublicationImage, MAX_IMAGE_BYTES};
use std::io::Seek;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct PackageAttachment {
    pub path: String,
    pub sha256: String,
    pub bytes: u64,
}

pub(super) fn attachment_path(hash: &str) -> String {
    format!("attachments/{hash}.png")
}

pub(super) fn prepare(
    manifest: &mut PackageManifest,
) -> Result<Vec<(PackageAttachment, PublicationImage)>, String> {
    let images = publication_metadata::images(&manifest.files)?;
    let attachments: Vec<_> = images
        .into_iter()
        .map(|(hash, image)| {
            (
                PackageAttachment {
                    path: attachment_path(&hash),
                    sha256: hash,
                    bytes: image.bytes,
                },
                image,
            )
        })
        .collect();
    if manifest.files.len().saturating_add(attachments.len()) > PACKAGE_MAX_FILES {
        return Err("资源与附件总数量超过上限".into());
    }
    manifest.attachments = attachments.iter().map(|(item, _)| item.clone()).collect();
    manifest.publications = publication_metadata::compact(&mut manifest.files)?;
    Ok(attachments)
}

pub(super) fn encoded_manifest(manifest: &PackageManifest) -> Result<Vec<u8>, String> {
    let bytes = serde_json::to_vec(manifest).map_err(|e| e.to_string())?;
    if bytes.len() > PACKAGE_MAX_MANIFEST_BYTES {
        return Err("manifest 超过 16 MiB 上限".into());
    }
    Ok(bytes)
}

pub(super) fn read_manifest<R: Read + Seek>(
    zip: &mut zip::ZipArchive<R>,
    versions: &[u8],
    file_limit: usize,
) -> Result<PackageManifest, String> {
    if zip.len() > file_limit.saturating_add(1) {
        return Err("加密包文件数超过上限".into());
    }
    let mut bytes = Vec::new();
    zip.by_name("manifest.json")
        .map_err(|_| "加密包缺少 manifest.json")?
        .take(PACKAGE_MAX_MANIFEST_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() > PACKAGE_MAX_MANIFEST_BYTES {
        return Err("manifest 超过 16 MiB 上限".into());
    }
    let mut manifest: PackageManifest =
        serde_json::from_slice(&bytes).map_err(|e| format!("manifest 无效：{e}"))?;
    if !versions.contains(&manifest.format_version)
        || manifest
            .files
            .len()
            .saturating_add(manifest.attachments.len())
            > file_limit
    {
        return Err("不支持的加密包版本或资源与附件数量超限".into());
    }
    publication_metadata::hydrate(&mut manifest.files, &manifest.publications)?;
    let expected = validate_list(&manifest.files, &manifest.attachments)?;
    let mut names = HashSet::new();
    for index in 0..zip.len() {
        let entry = zip.by_index(index).map_err(|e| e.to_string())?;
        let name = entry.name().map_err(|e| e.to_string())?;
        if name.contains('\\')
            || name.starts_with('/')
            || name.contains(':')
            || name.split('/').any(|part| part == ".." || part == ".")
            || !names.insert(name.to_ascii_lowercase())
        {
            return Err("包内路径无效或重名".into());
        }
        if name.starts_with("attachments/") && !expected.contains(name.as_ref()) {
            return Err("存在未列入清单的附件".into());
        }
    }
    for attachment in &manifest.attachments {
        let entry = zip
            .by_name(&attachment.path)
            .map_err(|_| "缺少作品图片附件")?;
        if entry.size() != attachment.bytes {
            return Err("作品图片附件大小不符".into());
        }
    }
    Ok(manifest)
}

pub(super) fn validate_list<'a>(
    files: impl IntoIterator<Item = &'a PackageFileMeta>,
    attachments: &[PackageAttachment],
) -> Result<HashSet<String>, String> {
    let images = publication_metadata::images(files)?;
    if images.len() != attachments.len() {
        return Err("作品图片与附件清单不一致".into());
    }
    let mut expected = HashSet::new();
    for attachment in attachments {
        let image = images
            .get(&attachment.sha256)
            .ok_or("附件没有对应的作品图片")?;
        if attachment.path != attachment_path(&attachment.sha256)
            || attachment.bytes != image.bytes
            || !expected.insert(attachment.path.clone())
        {
            return Err("附件路径、大小或重复记录无效".into());
        }
    }
    Ok(expected)
}

pub(super) fn read_image<R: Read>(input: R, image: &PublicationImage) -> Result<Vec<u8>, String> {
    let mut bytes = Vec::new();
    input
        .take(MAX_IMAGE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() as u64 != image.bytes
        || sha256_bytes(&bytes) != image.sha256.to_ascii_lowercase()
    {
        return Err("作品图片附件大小或摘要校验失败".into());
    }
    crate::workshop::validate_png(&bytes)?;
    Ok(bytes)
}

pub(super) fn store<R: Read + Seek>(
    zip: &mut zip::ZipArchive<R>,
    manifest: &PackageManifest,
    expanded: u64,
    limit: u64,
) -> Result<(), String> {
    let images = publication_metadata::images(&manifest.files)?;
    let total = images.values().try_fold(expanded, |sum, image| {
        sum.checked_add(image.bytes).ok_or("展开大小溢出")
    })?;
    if total > limit {
        return Err("资源与附件展开体积超过上限".into());
    }
    for attachment in &manifest.attachments {
        let image = images
            .get(&attachment.sha256)
            .ok_or("附件没有对应的作品图片")?;
        let entry = zip
            .by_name(&attachment.path)
            .map_err(|_| "缺少作品图片附件")?;
        let bytes = read_image(entry, image)?;
        crate::publication::put_image(&bytes, &image.name)?;
    }
    Ok(())
}
