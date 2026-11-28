//! 逐流验证离线 ZIP 并在提交阶段原子切换版本，失败保留当前安装。
//! 修改日期：2026-11-28。读取清单前验证归档双头，保留签名和流式文件校验。
use super::*;
fn install_dir(args: &Value) -> Result<PathBuf, String> {
    let text = args["path"]
        .as_str()
        .filter(|value| !value.trim().is_empty())
        .ok_or("请选择已签名的 UI 预览离线 ZIP")?;
    let path = PathBuf::from(text);
    if !path.is_file() {
        return Err("预览插件 ZIP 不存在".into());
    }
    let size = fs::metadata(&path)
        .map_err(|error| error.to_string())?
        .len();
    if size == 0 || size > MAX_PACKAGE_BYTES {
        return Err("预览插件 ZIP 大小超出限制".into());
    }
    Ok(path)
}

pub(super) fn unpack_archive(
    archive_path: &Path,
    destination: &Path,
    cancel: &AtomicBool,
) -> Result<PreviewManifest, String> {
    let mut archive =
        crate::zip_archive::open(fs::File::open(archive_path).map_err(|error| error.to_string())?)
            .map_err(|error| error.to_string())?;
    let raw = {
        let file = archive
            .by_name("plugin.json")
            .map_err(|_| "预览插件 ZIP 缺少签名清单")?;
        let mut bytes = Vec::new();
        file.take(MANIFEST_MAX_BYTES as u64 + 1)
            .read_to_end(&mut bytes)
            .map_err(|error| error.to_string())?;
        bytes
    };
    let signature = {
        let file = archive
            .by_name("plugin.sig")
            .map_err(|_| "预览插件 ZIP 缺少签名")?;
        let mut value = String::new();
        file.take(1024)
            .read_to_string(&mut value)
            .map_err(|error| error.to_string())?;
        value
    };
    let manifest = verify_manifest(&raw, &signature)?;
    if archive.len() != manifest.files.len() + 2 {
        return Err("预览插件 ZIP 含有签名清单之外的文件".into());
    }
    let expected: HashSet<String> = manifest
        .files
        .iter()
        .map(|file| file.path.to_ascii_lowercase())
        .chain(["plugin.json".into(), "plugin.sig".into()])
        .collect();
    let mut seen = HashSet::new();
    for index in 0..archive.len() {
        let file = archive.by_index(index).map_err(|error| error.to_string())?;
        let name = file.name().map_err(|error| error.to_string())?.into_owned();
        if file.is_dir()
            || !seen.insert(name.to_ascii_lowercase())
            || !expected.contains(&name.to_ascii_lowercase())
        {
            return Err("预览插件 ZIP 含有重复、目录或未清单路径".into());
        }
        if name == "plugin.json" || name == "plugin.sig" {
            continue;
        }
        let spec = manifest
            .files
            .iter()
            .find(|row| row.path == name)
            .ok_or("预览插件文件未在清单中")?;
        if file.size() != spec.bytes
            || file.size() > MAX_PACKAGE_BYTES
            || file.unix_mode().is_some_and(|mode| {
                matches!(mode & 0o170000, 0o040000 | 0o120000 | 0o060000 | 0o020000)
            })
        {
            return Err(format!("预览插件文件大小或类型无效：{name}"));
        }
        if cancel.load(Ordering::Acquire) {
            return Err("预览插件安装已取消".into());
        }
        let target = destination.join(&spec.path);
        ensure_dir(target.parent().ok_or("预览插件文件路径无效")?)
            .map_err(|error| error.to_string())?;
        let mut output = fs::File::create(&target).map_err(|error| error.to_string())?;
        let mut hash = Sha256::new();
        let mut count = 0u64;
        let mut buffer = [0u8; 64 * 1024];
        let mut input = file;
        loop {
            if cancel.load(Ordering::Acquire) {
                return Err("预览插件安装已取消".into());
            }
            let read = input.read(&mut buffer).map_err(|error| error.to_string())?;
            if read == 0 {
                break;
            }
            count = count
                .checked_add(read as u64)
                .ok_or("预览插件文件大小溢出")?;
            if count > spec.bytes {
                return Err(format!("预览插件文件超过清单大小：{name}"));
            }
            hash.update(&buffer[..read]);
            output
                .write_all(&buffer[..read])
                .map_err(|error| error.to_string())?;
        }
        let digest = format!("{:x}", hash.finalize());
        if count != spec.bytes || !digest.eq_ignore_ascii_case(&spec.sha256) {
            return Err(format!("预览插件文件摘要或大小不符：{name}"));
        }
        output.sync_all().map_err(|error| error.to_string())?;
    }
    if seen.len() != expected.len() {
        return Err("预览插件 ZIP 缺少清单文件".into());
    }
    fs::write(destination.join("plugin.json"), raw).map_err(|error| error.to_string())?;
    fs::write(destination.join("plugin.sig"), signature).map_err(|error| error.to_string())?;
    Ok(manifest)
}

fn write_current(id: &str) -> Result<(), String> {
    let directory = root();
    ensure_dir(&directory).map_err(|error| error.to_string())?;
    let temporary = directory.join(format!("current-{}.tmp", uuid::Uuid::new_v4().simple()));
    fs::write(&temporary, id).map_err(|error| error.to_string())?;
    #[cfg(windows)]
    let result = {
        use std::os::windows::ffi::OsStrExt;
        use windows::{core::PCWSTR, Win32::Storage::FileSystem::*};
        let from = temporary
            .as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect::<Vec<_>>();
        let to = directory
            .join("current")
            .as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect::<Vec<_>>();
        unsafe {
            MoveFileExW(
                PCWSTR(from.as_ptr()),
                PCWSTR(to.as_ptr()),
                MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
            )
            .map_err(|error| error.to_string())
        }
    };
    #[cfg(not(windows))]
    let result =
        fs::rename(&temporary, directory.join("current")).map_err(|error| error.to_string());
    if result.is_err() {
        let _ = fs::remove_file(temporary);
    }
    result
}

pub(crate) async fn install(
    app: &tauri::AppHandle,
    id: &str,
    args: Value,
    cancel: &Arc<AtomicBool>,
) -> Result<Value, String> {
    let archive = install_dir(&args)?;
    let handle = app.clone();
    let task_id = id.to_string();
    let flag = cancel.clone();
    tauri::async_runtime::spawn_blocking(move || {
        install_blocking(&handle, &task_id, &archive, &flag)
    })
    .await
    .map_err(|error| error.to_string())?
}

fn install_blocking(
    app: &tauri::AppHandle,
    task_id: &str,
    archive: &Path,
    cancel: &AtomicBool,
) -> Result<Value, String> {
    let _guard = version_lock().lock().map_err(|_| "预览插件版本锁不可用")?;
    ensure_dir(&versions_root()).map_err(|error| error.to_string())?;
    let install_id = uuid::Uuid::new_v4().simple().to_string();
    let installed = versions_root().join(&install_id);
    let pending = versions_root().join(format!(".pending-{install_id}"));
    fs::create_dir(&pending).map_err(|error| error.to_string())?;
    let result = (|| {
        let manifest = unpack_archive(archive, &pending, cancel)?;
        let (pages, _) = index_metadata(&pending, &manifest)?;
        if cancel.load(Ordering::Acquire) {
            return Err("预览插件安装已取消".into());
        }
        app.state::<tasks::TaskManager>().update(
            app,
            task_id,
            "verify",
            "预览插件签名、清单与资源索引已验证",
            0.0,
            None,
        );
        crate::tasks::commit_phase(app)?;
        fs::rename(&pending, &installed).map_err(|error| error.to_string())?;
        write_current(&install_id)?;
        manifest_cache()
            .lock()
            .map_err(|_| "预览插件缓存不可用")?
            .clear();
        Ok(json!({"installed":true,"version":manifest.version,"pages":pages}))
    })();
    if pending.exists() {
        let _ = fs::remove_dir_all(&pending);
    }
    if result.is_err()
        && installed.exists()
        && current_install_id().ok().as_deref() != Some(&install_id)
    {
        let _ = fs::remove_dir_all(&installed);
    }
    result
}
