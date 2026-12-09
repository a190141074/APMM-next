//! APX 候选身份核对与物理路径去重；只读游戏元数据，不创建目录或改写玩家配置。
//! 修改日期：2026-12-08。新增物理目录身份及受限 app.info 路径解析。
use std::path::{Path, PathBuf};

/// 链接、相对片段和 Windows 大小写差异属于同一个物理目录。
pub(super) fn path_identity(path: &Path) -> String {
    let canonical = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    let value = canonical.to_string_lossy().replace('\\', "/");
    let value = value.trim_end_matches('/').to_string();
    if cfg!(windows) {
        value.to_lowercase()
    } else {
        value
    }
}

pub(super) fn unique_existing(paths: Vec<PathBuf>) -> Vec<PathBuf> {
    let mut seen = std::collections::HashSet::new();
    let mut result: Vec<_> = paths
        .into_iter()
        .filter(|path| path.is_dir() && seen.insert(path_identity(path)))
        .collect();
    result.sort();
    result
}

/// Unity 的 app.info 决定实际 LocalLow 公司与产品路径；缺失时才回退渠道默认值。
pub(super) fn locallow_candidates(
    roots: &[PathBuf],
    data_name: &str,
    default_product: &str,
    base: &Path,
) -> Vec<PathBuf> {
    let identities: Vec<_> = roots
        .iter()
        .filter_map(|root| {
            let info = root.join(data_name).join("app.info");
            if std::fs::metadata(&info).ok()?.len() > 4096 {
                return None;
            }
            let contents = std::fs::read_to_string(info).ok()?;
            let mut lines = contents.trim_start_matches('\u{feff}').lines();
            let company = lines.next()?.trim();
            let product = lines.next()?.trim();
            if !safe_segment(company) || !safe_segment(product) {
                return None;
            }
            Some(base.join(company).join(product))
        })
        .collect();
    if identities.is_empty() {
        vec![base.join("feimo").join(default_product)]
    } else {
        identities
    }
}

fn safe_segment(value: &str) -> bool {
    !value.is_empty()
        && !matches!(value, "." | "..")
        && !value.chars().any(|c| {
            c.is_control() || matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
        })
}
