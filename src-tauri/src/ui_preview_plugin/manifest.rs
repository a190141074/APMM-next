//! 校验签名清单、索引以及文件边界，安装与读取共用同一契约。
use super::*;
pub(crate) fn valid_install_id(value: &str) -> bool {
    value.len() == 32
        && value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

pub(super) fn valid_sha256(value: &str) -> bool {
    value.len() == 64 && value.bytes().all(|byte| byte.is_ascii_hexdigit())
}

/// 校验包内所有路径为唯一、短小的 POSIX 相对路径。
pub(super) fn valid_package_path(path: &str) -> bool {
    if path.is_empty() || path.len() > 512 || !path.is_ascii() {
        return false;
    }
    path.split('/').all(|segment| {
        !segment.is_empty()
            && segment != "."
            && segment != ".."
            && segment.len() <= 128
            && segment
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.'))
    })
}

pub(super) fn is_object_path(path: &str) -> bool {
    path.strip_prefix("objects/").is_some_and(valid_sha256)
}

pub(super) fn parse_hex(value: &str) -> Result<Vec<u8>, String> {
    if value.len() % 2 != 0 || !value.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        return Err("签名或摘要编码无效".into());
    }
    (0..value.len())
        .step_by(2)
        .map(|index| {
            u8::from_str_radix(&value[index..index + 2], 16).map_err(|error| error.to_string())
        })
        .collect()
}

pub(super) fn trusted_public_key() -> Result<[u8; 32], String> {
    let config = crate::aux_manifest::config();
    let text = config["publicKey"].as_str().ok_or("缺少预览插件公钥")?;
    parse_hex(text)?
        .try_into()
        .map_err(|_| "预览插件公钥长度无效".into())
}

pub(super) fn validate_manifest(manifest: &PreviewManifest) -> Result<(), String> {
    if manifest.schema != 1
        || manifest.id != "ui-preview"
        || manifest.protocol != 1
        || manifest.platform != "windows-x86_64"
    {
        return Err("预览插件标识、协议或平台不兼容".into());
    }
    semver::Version::parse(&manifest.version).map_err(|error| error.to_string())?;
    let application =
        semver::Version::parse(env!("CARGO_PKG_VERSION")).map_err(|error| error.to_string())?;
    if !semver::VersionReq::parse(&manifest.app_range)
        .map_err(|error| error.to_string())?
        .matches(&application)
    {
        return Err("预览插件与当前 APMM 版本不兼容".into());
    }
    if manifest.entrypoint != "viewer/index.html"
        || manifest.files.is_empty()
        || manifest.files.len() > MAX_PACKAGE_FILES
    {
        return Err("预览插件入口或文件数量无效".into());
    }
    let mut names = HashSet::new();
    let mut total = 0u64;
    let mut has_entrypoint = false;
    let mut has_index = false;
    for file in &manifest.files {
        if !valid_package_path(&file.path)
            || !names.insert(file.path.to_ascii_lowercase())
            || !valid_sha256(&file.sha256)
        {
            return Err("预览插件清单包含重复路径或无效摘要".into());
        }
        if !is_object_path(&file.path)
            && content_type(&file.path, &manifest.entrypoint, None).is_none()
        {
            return Err(format!("预览插件包含不支持的静态文件类型：{}", file.path));
        }
        total = total.checked_add(file.bytes).ok_or("预览插件总大小溢出")?;
        if total > MAX_PACKAGE_BYTES {
            return Err("预览插件解压大小超限".into());
        }
        has_entrypoint |= file.path == manifest.entrypoint;
        has_index |= file.path == "preview-index.json";
    }
    if !has_entrypoint || !has_index {
        return Err("预览插件缺少入口页面或资源索引".into());
    }
    Ok(())
}

pub(super) fn verify_manifest_with_key(
    raw: &[u8],
    signature_hex: &str,
    public: &[u8; 32],
) -> Result<PreviewManifest, String> {
    if raw.len() > MANIFEST_MAX_BYTES {
        return Err("预览插件清单过大".into());
    }
    let signature = Signature::from_slice(&parse_hex(signature_hex.trim())?)
        .map_err(|error| error.to_string())?;
    VerifyingKey::from_bytes(public)
        .map_err(|error| error.to_string())?
        .verify(raw, &signature)
        .map_err(|_| "预览插件签名校验失败")?;
    let manifest: PreviewManifest =
        serde_json::from_slice(raw).map_err(|error| error.to_string())?;
    validate_manifest(&manifest)?;
    Ok(manifest)
}

pub(super) fn verify_manifest(raw: &[u8], signature_hex: &str) -> Result<PreviewManifest, String> {
    verify_manifest_with_key(raw, signature_hex, &trusted_public_key()?)
}

pub(super) fn checked_file(
    root: &Path,
    file: &PreviewFile,
    max_bytes: u64,
) -> Result<Vec<u8>, String> {
    if file.bytes > max_bytes {
        return Err("预览插件资源超过单文件预算".into());
    }
    let path = root.join(&file.path);
    ensure_plain_path(root, &path)?;
    let metadata = fs::symlink_metadata(&path).map_err(|error| error.to_string())?;
    if metadata.file_type().is_symlink() || !metadata.is_file() || metadata.len() != file.bytes {
        return Err(format!("预览插件文件类型或大小无效：{}", file.path));
    }
    let real_root = root.canonicalize().map_err(|error| error.to_string())?;
    let real_path = path.canonicalize().map_err(|error| error.to_string())?;
    if !real_path.starts_with(&real_root) {
        return Err("预览插件路径越界".into());
    }
    let mut bytes = Vec::with_capacity(file.bytes as usize);
    fs::File::open(&real_path)
        .map_err(|error| error.to_string())?
        .take(max_bytes + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    if bytes.len() as u64 == file.bytes
        && crate::sha256_bytes(&bytes).eq_ignore_ascii_case(&file.sha256)
    {
        Ok(bytes)
    } else {
        Err(format!("预览插件 SHA-256 不匹配：{}", file.path))
    }
}

pub(super) fn ensure_plain_path(root: &Path, path: &Path) -> Result<(), String> {
    let relative = path.strip_prefix(root).map_err(|_| "预览资源路径越界")?;
    let mut current = root.to_path_buf();
    for part in std::iter::once(None).chain(relative.components().map(Some)) {
        if let Some(part) = part {
            current.push(part.as_os_str());
        }
        let metadata = fs::symlink_metadata(&current).map_err(|error| error.to_string())?;
        let mut linked = metadata.file_type().is_symlink();
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            linked |= metadata.file_attributes() & 0x400 != 0;
        }
        if linked {
            return Err("预览资源路径不能包含符号链接或重解析点".into());
        }
    }
    Ok(())
}

pub(super) fn read_signed_manifest(directory: &Path) -> Result<PreviewManifest, String> {
    let raw = fs::read(directory.join("plugin.json")).map_err(|error| error.to_string())?;
    let signature =
        fs::read_to_string(directory.join("plugin.sig")).map_err(|error| error.to_string())?;
    verify_manifest(&raw, &signature)
}

pub(super) fn index_metadata(
    root: &Path,
    manifest: &PreviewManifest,
) -> Result<(usize, HashMap<String, String>), String> {
    let index_file = manifest
        .files
        .iter()
        .find(|file| file.path == "preview-index.json")
        .ok_or("预览插件资源索引缺失")?;
    let bytes = checked_file(root, index_file, INDEX_MAX_BYTES)?;
    let index: Value = serde_json::from_slice(&bytes).map_err(|error| error.to_string())?;
    if index["schema"] != "apmm.ui-preview-index" || index["version"] != 1 {
        return Err("预览插件资源索引版本无效".into());
    }
    let pages = index["pages"].as_array().ok_or("预览插件页面索引无效")?;
    if pages.is_empty() || pages.len() > 100 {
        return Err("预览插件页面数量无效".into());
    }
    let listed: HashMap<&str, &PreviewFile> = manifest
        .files
        .iter()
        .map(|file| (file.path.as_str(), file))
        .collect();
    let mut object_mime = HashMap::new();
    for value in index["resources"]
        .as_object()
        .into_iter()
        .flat_map(|kinds| kinds.values())
        .flat_map(|scenes| {
            scenes
                .as_object()
                .into_iter()
                .flat_map(|rows| rows.values())
        })
        .flat_map(|resources| {
            resources
                .as_object()
                .into_iter()
                .flat_map(|items| items.values())
        })
        .chain(
            index["playerAssets"]
                .as_object()
                .into_iter()
                .flat_map(|items| items.values()),
        )
    {
        let Some(path) = value["path"].as_str() else {
            continue;
        };
        if !is_object_path(path) {
            return Err("预览索引含有无效对象路径".into());
        }
        let file = listed.get(path).ok_or("预览索引引用的对象不在签名清单中")?;
        if value["sha256"]
            .as_str()
            .is_none_or(|hash| !hash.eq_ignore_ascii_case(&file.sha256))
            || value["bytes"].as_u64() != Some(file.bytes)
        {
            return Err("预览索引对象摘要或大小与签名清单不符".into());
        }
        let mime = value["mime"].as_str().ok_or("预览索引对象缺少 MIME")?;
        if !matches!(
            mime,
            "image/png"
                | "image/jpeg"
                | "image/webp"
                | "font/ttf"
                | "font/otf"
                | "font/woff"
                | "font/woff2"
        ) {
            return Err("预览索引声明了不支持的对象 MIME".into());
        }
        object_mime.insert(path.to_string(), mime.to_string());
    }
    Ok((pages.len(), object_mime))
}
