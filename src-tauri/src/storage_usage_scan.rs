//! 只读取普通文件元数据的空间扫描器，不跟随链接，不创建或删除目录。
use std::{
    fs,
    path::{Component, Path, PathBuf},
};
#[derive(Default, Debug)]
pub(super) struct Scan {
    pub bytes: u64,
    pub files: u64,
    pub error_count: u64,
    pub errors: Vec<String>,
    pub skipped_links: u64,
    pub overlap_roots: u64,
    pub state: &'static str,
    pub can_reveal: bool,
}
/// 仅保存有限条错误详情，完整失败次数仍然累计，避免坏盘产生无界 IPC 载荷。
impl Scan {
    fn error(&mut self, path: &Path, message: impl std::fmt::Display) {
        self.error_count += 1;
        if self.errors.len() < 32 {
            self.errors.push(format!("{}：{message}", path.display()));
        }
    }
}

fn normalized(path: &Path) -> Result<PathBuf, std::io::Error> {
    #[cfg(windows)]
    let input = {
        let raw = path.to_string_lossy().to_lowercase().replace('/', "\\");
        let raw = if let Some(unc) = raw.strip_prefix(r"\\?\unc\") {
            format!(r"\\{unc}")
        } else {
            raw.strip_prefix(r"\\?\").unwrap_or(&raw).to_string()
        };
        PathBuf::from(raw)
    };
    #[cfg(windows)]
    let path = input.as_path();
    let absolute = std::path::absolute(path)?;
    let mut result = PathBuf::new();
    for component in absolute.components() {
        match component {
            Component::CurDir => {}
            Component::ParentDir => {
                result.pop();
            }
            value => result.push(value.as_os_str()),
        }
    }
    #[cfg(windows)]
    let result = PathBuf::from(result.to_string_lossy().to_lowercase().replace('/', "\\"));
    Ok(result)
}

pub(super) fn linked(metadata: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        metadata.file_attributes() & 0x400 != 0
    }
    #[cfg(not(windows))]
    {
        metadata.file_type().is_symlink()
    }
}

/// 根及其祖先都必须是普通路径；否则直接读取根的元数据可能已经跨过 junction。
pub(super) fn plain_root(path: &Path) -> Result<fs::Metadata, std::io::Error> {
    let root = normalized(path)?;
    let path = root.as_path();
    let mut current = PathBuf::new();
    let mut components = path.components().peekable();
    while let Some(component) = components.next() {
        current.push(component.as_os_str());
        let metadata = fs::symlink_metadata(&current)?;
        if linked(&metadata) {
            return Ok(metadata);
        }
        if components.peek().is_some() && !metadata.is_dir() {
            return Err(std::io::Error::new(
                std::io::ErrorKind::InvalidInput,
                "路径祖先不是目录",
            ));
        }
    }
    fs::symlink_metadata(path)
}

/// 每个嵌套根由自己的类别统计，重复根仅第一次计数；整个过程不跟随链接。
pub(super) fn scan(root: &Path, all_roots: &[PathBuf], seen: &mut Vec<PathBuf>) -> Scan {
    let mut result = Scan::default();
    let root = match normalized(root) {
        Ok(path) => path,
        Err(error) => {
            result.state = "error";
            result.error(root, error);
            return result;
        }
    };
    let metadata = match plain_root(&root) {
        Ok(value) => value,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            result.state = "missing";
            return result;
        }
        Err(error) => {
            result.state = "error";
            result.error(&root, error);
            return result;
        }
    };
    if linked(&metadata) {
        result.state = "link";
        result.skipped_links = 1;
        return result;
    }
    result.can_reveal = metadata.is_dir() || metadata.is_file();
    if seen.contains(&root) {
        result.state = "overlap";
        result.overlap_roots = 1;
        return result;
    }
    seen.push(root.clone());
    let excluded: Vec<_> = all_roots
        .iter()
        .filter_map(|p| normalized(p).ok())
        .filter(|p| p != &root && p.starts_with(&root))
        .collect();
    let mut pending = vec![(root, metadata)];
    while let Some((path, _)) = pending.pop() {
        // 目录排队后仍可能被替换；进入前重读祖先与自身，失败保留部分统计。
        let metadata = match plain_root(&path) {
            Ok(value) if linked(&value) => {
                result.skipped_links += 1;
                continue;
            }
            Ok(value) => value,
            Err(error) => {
                result.error(&path, error);
                continue;
            }
        };
        if metadata.is_file() {
            result.files = result.files.saturating_add(1);
            result.bytes = result.bytes.saturating_add(metadata.len());
        } else if metadata.is_dir() {
            let entries = match fs::read_dir(&path) {
                Ok(value) => value,
                Err(error) => {
                    result.error(&path, error);
                    continue;
                }
            };
            for entry in entries {
                let entry = match entry {
                    Ok(value) => value,
                    Err(error) => {
                        result.error(&path, error);
                        continue;
                    }
                };
                let child = entry.path();
                if normalized(&child).is_ok_and(|key| excluded.contains(&key)) {
                    result.overlap_roots += 1;
                    continue;
                }
                match fs::symlink_metadata(&child) {
                    Ok(value) if linked(&value) => result.skipped_links += 1,
                    Ok(value) => pending.push((child, value)),
                    Err(error) => result.error(&child, error),
                }
            }
        }
    }
    result.state = if result.error_count == 0 {
        "ready"
    } else {
        "partial"
    };
    result
}
