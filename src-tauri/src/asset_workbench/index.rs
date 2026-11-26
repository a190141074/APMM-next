//! 资产索引读取与受控原图验证；不触发扫描或写入游戏。修改记录：2026-11-26。
use super::*;

/// 只读取已提交索引；打开页面、筛选和恢复方案都不会启动扫描。
pub(crate) fn load_index(root: &Path) -> Result<AssetIndex, String> {
    let path = root.join("workbench/index.json");
    if !path.exists() {
        return Ok(AssetIndex {
            schema_version: 1,
            ..Default::default()
        });
    }
    if fs::metadata(&path).map_err(|e| e.to_string())?.len() > MAX_INDEX_BYTES {
        return Err("资产索引超过读取上限".into());
    }
    let mut bytes = Vec::new();
    fs::File::open(&path)
        .map_err(|e| e.to_string())?
        .take(MAX_INDEX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() as u64 > MAX_INDEX_BYTES {
        return Err("资产索引超过读取上限".into());
    }
    let index: AssetIndex =
        serde_json::from_slice(&bytes).map_err(|e| format!("资产索引无法读取：{e}"))?;
    validate_index(&index)?;
    Ok(index)
}

pub(super) fn validate_index(index: &AssetIndex) -> Result<(), String> {
    if index.schema_version != 1
        || index.resources.len() > MAX_ITEMS
        || index.catalog_fingerprint.len() > 256
    {
        return Err("资产索引格式或数量不受支持".into());
    }
    let mut seen = HashSet::new();
    for row in &index.resources {
        if row.id.is_empty()
            || row.id.len() > 2048
            || row.name.len() > 4096
            || !seen.insert(&row.id)
        {
            return Err("资产索引包含无效或重复身份".into());
        }
        if !matches!(row.kind.as_str(), "texture" | "sprite" | "fgui-sprite")
            || !matches!(
                row.status.as_str(),
                "pending" | "ready" | "stale" | "missing" | "unsupported" | "failed" | "retired"
            )
        {
            return Err("资产索引包含未知类型或状态".into());
        }
    }
    Ok(())
}

/// 图片协议只接受 outimg 下经摘要验证的 PNG，不信任索引中的任意绝对路径。
pub(crate) fn checked_image(root: &Path, row: &AssetRecord) -> Result<PathBuf, String> {
    let relative = crate::apx::safe_relative_path(row.image_path.as_deref().ok_or("图片尚未提取")?)
        .ok_or("原图路径无效")?;
    if !relative.starts_with("outimg")
        || relative.extension().and_then(|v| v.to_str()) != Some("png")
    {
        return Err("原图路径不在受控目录".into());
    }
    let base = root
        .join("outimg")
        .canonicalize()
        .map_err(|_| "原图目录不存在")?;
    let path = root
        .join(relative)
        .canonicalize()
        .map_err(|_| "原图文件不存在")?;
    if !path.starts_with(base) || !path.is_file() {
        return Err("原图路径越界".into());
    }
    let hash = row
        .sha256
        .as_deref()
        .filter(|v| v.len() == 64 && v.bytes().all(|c| c.is_ascii_hexdigit()))
        .ok_or("原图缺少有效摘要")?;
    if !crate::originals::valid_local(&path, hash) {
        return Err("原图摘要不匹配，请重新提取".into());
    }
    let mut signature = [0u8; 8];
    fs::File::open(&path)
        .and_then(|mut f| f.read_exact(&mut signature))
        .map_err(|e| e.to_string())?;
    if signature != *b"\x89PNG\r\n\x1a\n" {
        return Err("原图不是有效 PNG".into());
    }
    Ok(path)
}
