//! 仅提供签名静态资源和已发布会话的派生 PNG；不提供任意文件读取。
use super::*;
pub(super) fn parse_request_path(path: &str) -> Option<(String, String)> {
    if path.len() > 1024 || !path.starts_with('/') || path.contains('%') || path.contains('\\') {
        return None;
    }
    let relative = path.strip_prefix('/')?;
    let (install_id, file) = relative.split_once('/')?;
    if !valid_install_id(install_id) || !valid_package_path(file) {
        return None;
    }
    Some((install_id.to_string(), file.to_string()))
}

pub(super) fn session_cache() -> &'static Mutex<Vec<Arc<ModSessionAssets>>> {
    static CACHE: OnceLock<Mutex<Vec<Arc<ModSessionAssets>>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(Vec::new()))
}

pub(super) fn valid_session_id(value: &str) -> bool {
    value.len() == 20
        && value
            .bytes()
            .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
}

pub(super) fn valid_mod_relative_path(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 240
        && !value.starts_with('/')
        && value
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"_./-".contains(&byte))
        && value
            .split('/')
            .all(|part| !part.is_empty() && part != "." && part != "..")
}

pub(super) fn read_session_assets(session_id: &str) -> Result<Arc<ModSessionAssets>, String> {
    if !valid_session_id(session_id) {
        return Err("Mod 预览会话标识无效".into());
    }
    if let Some(session) = session_cache()
        .lock()
        .map_err(|_| "Mod 预览缓存不可用")?
        .iter()
        .find(|value| value.id == session_id)
        .cloned()
    {
        return Ok(session);
    }
    let root = data_dir().join("assets/mod-previews");
    let real_root = root.canonicalize().map_err(|_| "Mod 预览会话不存在")?;
    let directory = root
        .join(session_id)
        .canonicalize()
        .map_err(|_| "Mod 预览会话已过期")?;
    if directory.parent() != Some(real_root.as_path()) {
        return Err("Mod 预览会话路径越界".into());
    }
    let path = directory.join("preview.json");
    let metadata = fs::symlink_metadata(&path).map_err(|error| error.to_string())?;
    if metadata.file_type().is_symlink() || !metadata.is_file() || metadata.len() > 24 * 1024 * 1024
    {
        return Err("Mod 预览会话文件无效或过大".into());
    }
    let session: Value =
        serde_json::from_slice(&fs::read(path).map_err(|error| error.to_string())?)
            .map_err(|error| error.to_string())?;
    if session["schema"] != "apmm.mod-preview"
        || session["schema_version"] != 1
        || session["id"] != session_id
    {
        return Err("Mod 预览会话身份或版本不匹配".into());
    }
    let mut overrides = HashMap::new();
    for row in session["overrides"]
        .as_object()
        .into_iter()
        .flat_map(|rows| rows.values())
    {
        let Some(relative) = row["path"].as_str() else {
            continue;
        };
        let Some(hash) = row["sha256"].as_str().filter(|hash| valid_sha256(hash)) else {
            continue;
        };
        if !relative.starts_with("mods/")
            || !relative.ends_with(".png")
            || !valid_mod_relative_path(relative)
        {
            return Err("Mod 覆盖素材路径无效".into());
        }
        overrides
            .entry(hash.to_ascii_lowercase())
            .or_insert_with(|| relative.to_string());
    }
    let install_id = session["pluginInstallId"]
        .as_str()
        .filter(|id| valid_install_id(id))
        .ok_or("Mod 会话未绑定签名插件")?
        .to_string();
    let result = Arc::new(ModSessionAssets {
        id: session_id.to_string(),
        install_id,
        root: directory,
        overrides,
    });
    let mut cache = session_cache().lock().map_err(|_| "Mod 预览缓存不可用")?;
    cache.retain(|value| value.id != session_id);
    cache.push(result.clone());
    if cache.len() > 8 {
        cache.remove(0);
    }
    Ok(result)
}

pub(super) fn read_mod_asset(
    install_id: &str,
    session_id: &str,
    asset_key: &str,
) -> Result<Vec<u8>, String> {
    let session = read_session_assets(session_id)?;
    if session.install_id != install_id {
        return Err("Mod 预览会话绑定了不同的插件版本".into());
    }
    let relative = session
        .overrides
        .get(&asset_key.to_ascii_lowercase())
        .ok_or("Mod 素材未在此预览会话中声明")?;
    let path = session.root.join(relative);
    ensure_plain_path(&session.root, &path)?;
    let metadata = fs::symlink_metadata(&path).map_err(|error| error.to_string())?;
    if metadata.file_type().is_symlink()
        || !metadata.is_file()
        || metadata.len() > MOD_ASSET_MAX_BYTES
    {
        return Err("Mod 预览素材类型或大小无效".into());
    }
    let real_root = session
        .root
        .canonicalize()
        .map_err(|error| error.to_string())?;
    let real_path = path.canonicalize().map_err(|error| error.to_string())?;
    if !real_path.starts_with(&real_root) {
        return Err("Mod 预览素材路径越界".into());
    }
    let mut file = fs::File::open(&real_path).map_err(|error| error.to_string())?;
    let mut bytes = Vec::with_capacity(metadata.len() as usize);
    let mut hash = Sha256::new();
    let mut buffer = [0u8; 32 * 1024];
    loop {
        let count = file.read(&mut buffer).map_err(|error| error.to_string())?;
        if count == 0 {
            break;
        }
        if bytes.len() as u64 + count as u64 > MOD_ASSET_MAX_BYTES {
            return Err("Mod 预览素材超过大小上限".into());
        }
        bytes.extend_from_slice(&buffer[..count]);
        hash.update(&buffer[..count]);
    }
    if !format!("{:x}", hash.finalize()).eq_ignore_ascii_case(asset_key) {
        return Err("Mod 预览素材摘要校验失败".into());
    }
    Ok(bytes)
}

pub(super) fn response(
    status: u16,
    mime: &'static str,
    bytes: Vec<u8>,
    html: bool,
) -> tauri::http::Response<Vec<u8>> {
    let builder = tauri::http::Response::builder()
        .status(status)
        .header("Content-Type", mime)
        .header("X-Content-Type-Options", "nosniff")
        .header("Cache-Control", "private, max-age=31536000, immutable")
        .header("Access-Control-Allow-Origin", "*");
    let builder = if html {
        builder.header("Content-Security-Policy", "default-src 'none'; script-src 'self' apmm-preview: http://apmm-preview.localhost; style-src 'self' apmm-preview: http://apmm-preview.localhost 'unsafe-inline'; img-src 'self' apmm-preview: http://apmm-preview.localhost data: blob:; font-src 'self' apmm-preview: http://apmm-preview.localhost data:; connect-src 'self' apmm-preview: http://apmm-preview.localhost; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors http://tauri.localhost http://localhost:1420 tauri://localhost")
    } else {
        builder
    };
    builder.body(bytes).unwrap_or_else(|_| crate::not_found())
}

pub(crate) fn serve(request: &tauri::http::Request<Vec<u8>>) -> tauri::http::Response<Vec<u8>> {
    if request.method() != tauri::http::Method::GET {
        return crate::not_found();
    }
    let uri = request.uri();
    let authority = uri.authority().map(|value| value.as_str());
    if !matches!(
        (uri.scheme_str(), authority),
        (Some("apmm-preview"), Some("localhost")) | (Some("http"), Some("apmm-preview.localhost"))
    ) {
        return crate::not_found();
    }
    let path = uri.path();
    let Some((install_id, relative)) = parse_request_path(path) else {
        return crate::not_found();
    };
    let Ok(plugin) = load_install(&install_id) else {
        return crate::not_found();
    };
    let parts: Vec<_> = relative.split('/').collect();
    if parts.len() == 3 && parts[0] == "mod-session" {
        if !valid_session_id(parts[1]) || !valid_sha256(parts[2]) {
            return crate::not_found();
        }
        return match read_mod_asset(&install_id, parts[1], parts[2]) {
            Ok(bytes) => response(200, "image/png", bytes, false),
            Err(_) => crate::not_found(),
        };
    }
    let Some(file) = plugin
        .manifest
        .files
        .iter()
        .find(|file| file.path == relative)
    else {
        return crate::not_found();
    };
    let mime = if is_object_path(&relative) {
        plugin.object_mime.get(&relative).map(String::as_str)
    } else {
        None
    };
    let Some(mime) = content_type(&relative, &plugin.manifest.entrypoint, mime) else {
        return crate::not_found();
    };
    match checked_file(&plugin.root, file, MAX_REQUEST_FILE_BYTES) {
        Ok(bytes) => response(200, mime, bytes, mime.starts_with("text/html")),
        Err(_) => crate::not_found(),
    }
}

pub(super) fn safe_object_mime(value: &str) -> Option<&'static str> {
    match value {
        "image/png" => Some("image/png"),
        "image/jpeg" => Some("image/jpeg"),
        "image/webp" => Some("image/webp"),
        "image/gif" => Some("image/gif"),
        "font/ttf" => Some("font/ttf"),
        "font/otf" => Some("font/otf"),
        "font/woff" => Some("font/woff"),
        "font/woff2" => Some("font/woff2"),
        _ => None,
    }
}

pub(super) fn content_type(
    path: &str,
    entrypoint: &str,
    declared: Option<&str>,
) -> Option<&'static str> {
    if is_object_path(path) {
        return safe_object_mime(declared?);
    }
    if path.ends_with(".html") {
        return (path == entrypoint).then_some("text/html; charset=utf-8");
    }
    let extension = Path::new(path).extension()?.to_str()?.to_ascii_lowercase();
    match extension.as_str() {
        "css" => Some("text/css; charset=utf-8"),
        "js" | "mjs" => Some("application/javascript; charset=utf-8"),
        "json" => Some("application/json; charset=utf-8"),
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "webp" => Some("image/webp"),
        "gif" => Some("image/gif"),
        "ttf" => Some("font/ttf"),
        "otf" => Some("font/otf"),
        "woff" => Some("font/woff"),
        "woff2" => Some("font/woff2"),
        "txt" | "md" => Some("text/plain; charset=utf-8"),
        _ => None,
    }
}
