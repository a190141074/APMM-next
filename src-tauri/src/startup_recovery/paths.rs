//! 恢复预检只读取普通路径；根身份和读前读后快照用于发现检查期间的换件。
use crate::*;

pub(super) fn regular(path: &Path) -> Result<(), String> {
    let path = std::path::absolute(path).map_err(|error| error.to_string())?;
    for ancestor in path.ancestors() {
        match fs::symlink_metadata(ancestor) {
            Ok(meta) => {
                let mut linked = meta.file_type().is_symlink();
                #[cfg(windows)]
                {
                    use std::os::windows::fs::MetadataExt;
                    linked |= meta.file_attributes() & 0x400 != 0;
                }
                if linked {
                    return Err(format!(
                        "启动恢复路径含链接，已停止检查：{}",
                        ancestor.display()
                    ));
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(error.to_string()),
        }
    }
    Ok(())
}

pub(super) fn identity(path: &Path) -> Result<String, String> {
    regular(path)?;
    #[cfg(windows)]
    {
        use std::os::windows::{fs::OpenOptionsExt, io::AsRawHandle};
        use windows::Win32::{
            Foundation::HANDLE,
            Storage::FileSystem::{GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION},
        };
        let file = fs::OpenOptions::new()
            .read(true)
            .custom_flags(0x02000000)
            .open(path)
            .map_err(|error| error.to_string())?;
        let mut info = BY_HANDLE_FILE_INFORMATION::default();
        unsafe { GetFileInformationByHandle(HANDLE(file.as_raw_handle()), &mut info) }
            .map_err(|error| error.to_string())?;
        Ok(format!(
            "{}:{}:{}",
            info.dwVolumeSerialNumber, info.nFileIndexHigh, info.nFileIndexLow
        ))
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let meta = fs::metadata(path).map_err(|error| error.to_string())?;
        Ok(format!("{}:{}", meta.dev(), meta.ino()))
    }
    #[cfg(not(any(windows, unix)))]
    {
        Err("当前平台无法核验恢复目录身份".into())
    }
}

pub(super) fn root(path: &Path) -> Result<(PathBuf, String), String> {
    regular(path)?;
    if !path.is_dir() {
        return Err(format!("恢复位置不是现有目录：{}", path.display()));
    }
    let canonical = path.canonicalize().map_err(|error| error.to_string())?;
    let identity = identity(&canonical)?;
    Ok((canonical, identity))
}

pub(super) fn tree_bytes(root: &Path) -> Result<u64, String> {
    let mut pending = vec![root.to_path_buf()];
    let mut total = 0u64;
    while let Some(path) = pending.pop() {
        regular(&path)?;
        let meta = fs::symlink_metadata(&path).map_err(|error| error.to_string())?;
        if meta.is_dir() {
            for entry in fs::read_dir(&path).map_err(|error| error.to_string())? {
                pending.push(entry.map_err(|error| error.to_string())?.path());
            }
        } else if meta.is_file() {
            total = total.checked_add(meta.len()).ok_or("恢复材料大小溢出")?;
        } else {
            return Err(format!("恢复位置包含特殊文件：{}", path.display()));
        }
    }
    Ok(total)
}

#[cfg(windows)]
pub(super) fn available_space(path: &Path) -> Result<u64, String> {
    use std::os::windows::ffi::OsStrExt;
    use windows::{core::PCWSTR, Win32::Storage::FileSystem::GetDiskFreeSpaceExW};
    regular(path)?;
    let wide: Vec<u16> = path.as_os_str().encode_wide().chain(Some(0)).collect();
    let mut available = 0;
    unsafe { GetDiskFreeSpaceExW(PCWSTR(wide.as_ptr()), Some(&mut available), None, None) }
        .map_err(|error| format!("检查恢复空间失败：{error}"))?;
    Ok(available)
}

#[cfg(not(windows))]
pub(super) fn available_space(_path: &Path) -> Result<u64, String> {
    Err("当前平台尚未提供恢复可用空间检查，已停止预检".into())
}
