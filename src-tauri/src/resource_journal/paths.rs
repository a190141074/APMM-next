//! 恢复记录的路径与身份校验；路径上的链接和内容相同的换件都不能取得事务所有权。
// 修改记录：2026-11-27，为文件操作错误保留实际路径和系统原因。
use super::Fingerprint;
use crate::*;

pub(super) fn regular(path: &Path) -> Result<(), String> {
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
                    return Err(format!("资源事务路径含链接：{}", ancestor.display()));
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => {
                return Err(format!(
                    "读取资源事务路径属性失败：{}：{error}",
                    ancestor.display()
                ))
            }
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
        // 目录句柄也需要真实卷与文件编号，不能以目录路径代替目录身份。
        let file = fs::OpenOptions::new()
            .read(true)
            .custom_flags(0x02000000)
            .open(path)
            .map_err(|e| format!("打开资源事务身份句柄失败：{}：{e}", path.display()))?;
        let mut info = BY_HANDLE_FILE_INFORMATION::default();
        unsafe { GetFileInformationByHandle(HANDLE(file.as_raw_handle()), &mut info) }
            .map_err(|e| format!("读取资源事务文件身份失败：{}：{e}", path.display()))?;
        Ok(format!(
            "{}:{}:{}",
            info.dwVolumeSerialNumber, info.nFileIndexHigh, info.nFileIndexLow
        ))
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let meta = fs::metadata(path)
            .map_err(|e| format!("读取资源事务文件身份失败：{}：{e}", path.display()))?;
        Ok(format!("{}:{}", meta.dev(), meta.ino()))
    }
    #[cfg(not(any(windows, unix)))]
    {
        Err("当前平台无法核验文件身份".into())
    }
}

pub(super) fn fingerprint(path: &Path) -> Result<Option<Fingerprint>, String> {
    regular(path)?;
    match fs::symlink_metadata(path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("读取资源事务文件属性失败：{}：{e}", path.display())),
        Ok(meta) if meta.is_file() => {
            let identity = identity(path)?;
            let hash = sha256_file(path)
                .map_err(|e| format!("读取资源事务文件摘要失败：{}：{e}", path.display()))?;
            if self::identity(path)? != identity {
                return Err(format!("校验时文件被替换：{}", path.display()));
            }
            Ok(Some(Fingerprint { identity, hash }))
        }
        Ok(_) => Err(format!("资源事务目标不是普通文件：{}", path.display())),
    }
}

pub(super) fn require(path: &Path, expected: &Fingerprint) -> Result<(), String> {
    if fingerprint(path)?.as_ref() != Some(expected) {
        return Err(format!(
            "文件身份或摘要已改变，已保留恢复材料：{}",
            path.display()
        ));
    }
    Ok(())
}

pub(super) fn sync(path: &Path) -> Result<(), String> {
    fs::OpenOptions::new()
        .write(true)
        .open(path)
        .and_then(|f| f.sync_all())
        .map_err(|e| format!("同步资源事务文件失败：{}：{e}", path.display()))
}

/// 发布和回滚均拒绝覆盖在检查之后出现的外部文件。
pub(super) fn move_new(source: &Path, target: &Path) -> Result<(), String> {
    regular(source)?;
    regular(target)?;
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        let from = source
            .as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect::<Vec<_>>();
        let to = target
            .as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect::<Vec<_>>();
        unsafe {
            windows::Win32::Storage::FileSystem::MoveFileW(
                windows_core::PCWSTR(from.as_ptr()),
                windows_core::PCWSTR(to.as_ptr()),
            )
        }
        .map_err(|e| {
            format!(
                "移动资源事务文件失败：{} → {}：{e}",
                source.display(),
                target.display()
            )
        })
    }
    #[cfg(not(windows))]
    {
        fs::hard_link(source, target).map_err(|e| {
            format!(
                "链接资源事务文件失败：{} → {}：{e}",
                source.display(),
                target.display()
            )
        })?;
        fs::remove_file(source)
            .map_err(|e| format!("移除资源事务源文件失败：{}：{e}", source.display()))
    }
}

pub(super) fn write_record(path: &Path, value: &impl Serialize) -> Result<(), String> {
    regular(path)?;
    if path.exists() {
        return Err("资源事务记录已经存在，拒绝覆盖".into());
    }
    let pending = path.with_extension("part");
    regular(&pending)?;
    let bytes = serde_json::to_vec_pretty(value).map_err(|e| e.to_string())?;
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&pending)
        .map_err(|e| format!("创建资源事务记录失败：{}：{e}", pending.display()))?;
    file.write_all(&bytes)
        .and_then(|_| file.sync_all())
        .map_err(|e| format!("写入资源事务记录失败：{}：{e}", pending.display()))?;
    drop(file);
    fs::rename(&pending, path).map_err(|e| {
        format!(
            "发布资源事务记录失败：{} → {}：{e}",
            pending.display(),
            path.display()
        )
    })
}

pub(super) fn read_record<T: serde::de::DeserializeOwned>(path: &Path) -> Result<T, String> {
    regular(path)?;
    if !path.is_file()
        || fs::metadata(path)
            .map_err(|e| format!("读取资源事务记录属性失败：{}：{e}", path.display()))?
            .len()
            > 8 * 1024 * 1024
    {
        return Err(format!(
            "资源事务记录缺失或过大，已保留恢复材料：{}",
            path.display()
        ));
    }
    serde_json::from_slice(
        &fs::read(path).map_err(|e| format!("读取资源事务记录失败：{}：{e}", path.display()))?,
    )
    .map_err(|e| format!("资源事务记录损坏，已保留：{}：{e}", path.display()))
}

pub(super) fn leaf(name: &str) -> Result<(), String> {
    if name.is_empty()
        || name.len() > 255
        || name == "."
        || name == ".."
        || name.ends_with([' ', '.'])
        || name
            .chars()
            .any(|c| c < ' ' || matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|'))
    {
        return Err("资源事务名称无效".into());
    }
    Ok(())
}
