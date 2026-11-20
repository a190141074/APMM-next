//! 用途：发布、读取和回收仅由预览拥有的派生缓存。
use crate::*;
use serde_json::{json, Value};

/// 功能：校验仅含二十位小写摘要的会话 ID。入参：标识。返回：是否有效。异常：无。
pub(crate) fn valid_id(id: &str) -> bool {
    id.len() == 20
        && id
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

/// 功能：创建独立缓存事务目录。入参：缓存根和 ID。返回：待发布目录。异常：ID 或目录无效。
pub(crate) fn begin(root: &Path, id: &str) -> Result<PathBuf, String> {
    if !valid_id(id) {
        return Err("预览会话标识无效".into());
    }
    fs::create_dir_all(root).map_err(|e| e.to_string())?;
    let dir = root.join(format!(".pending-{id}"));
    fs::create_dir(&dir).map_err(|e| e.to_string())?;
    fs::write(dir.join(".preview-owned"), b"apmm.mod-preview.v1").map_err(|e| e.to_string())?;
    Ok(dir)
}

/// 功能：删除已验证位于专用缓存内且有所有权标记的目录。入参：缓存根和目录。返回：无。异常：越界或目录不是预览拥有。
pub(crate) fn remove_owned(root: &Path, dir: &Path) -> Result<(), String> {
    let parent = root.canonicalize().map_err(|e| e.to_string())?;
    let real = dir.canonicalize().map_err(|e| e.to_string())?;
    if real.parent() != Some(parent.as_path())
        || fs::read(real.join(".preview-owned")).ok().as_deref() != Some(b"apmm.mod-preview.v1")
    {
        return Err("拒绝清理非预览拥有的目录".into());
    }
    fs::remove_dir_all(real).map_err(|e| e.to_string())
}

/// 功能：只保存场景元数据与来源；官方资产由安装插件复用。入参：源场景目录、待发布目录和会话。返回：无。异常：素材越界或写入失败。
pub(crate) fn write(_base: &Path, dir: &Path, session: &Value) -> Result<(), String> {
    let encoded = serde_json::to_vec(session).map_err(|error| error.to_string())?;
    if encoded.len() > 24 * 1024 * 1024 {
        return Err("Mod 预览描述超过预算".into());
    }
    fs::write(dir.join("preview.json"), encoded).map_err(|error| error.to_string())?;
    Ok(())
}
/// 功能：原子发布新会话，并保留最多八个已发布快照。入参：缓存根、待发布目录和 ID。返回：最终目录。异常：发布失败。
pub(crate) fn publish(root: &Path, dir: &Path, id: &str) -> Result<PathBuf, String> {
    let destination = root.join(id);
    commit(dir, &destination)?;
    let mut owned: Vec<_> = fs::read_dir(root)
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            if !valid_id(&name) || name == id || !e.path().join("preview.json").is_file() {
                return None;
            }
            Some((e.metadata().ok()?.modified().ok()?, e.path()))
        })
        .collect();
    owned.sort_by(|a, b| b.0.cmp(&a.0));
    for (_, old) in owned.into_iter().skip(7) {
        let _ = remove_owned(root, &old);
    }
    Ok(destination)
}

/// 功能：在专用缓存内有界读取会话。入参：根目录及 ID。返回：会话和图片目录。异常：越界、缺失或格式无效。
pub(crate) fn read(root: &Path, id: &str) -> Result<Value, String> {
    if !valid_id(id) {
        return Err("预览标识无效".into());
    }
    let real_root = root.canonicalize().map_err(|_| "尚无 Mod 预览快照")?;
    let dir = root
        .join(id)
        .canonicalize()
        .map_err(|_| "预览快照已过期，请刷新")?;
    if dir.parent() != Some(real_root.as_path()) {
        return Err("预览路径越界".into());
    }
    let mut bytes = Vec::new();
    fs::File::open(dir.join("preview.json"))
        .map_err(|e| e.to_string())?
        .take(24 * 1024 * 1024 + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() > 24 * 1024 * 1024 {
        return Err("预览会话超过预算".into());
    }
    let session: Value = serde_json::from_slice(&bytes).map_err(|e| e.to_string())?;
    if session["schema"] != "apmm.mod-preview"
        || session["schema_version"] != 1
        || session["id"] != id
    {
        return Err("预览会话身份不匹配".into());
    }
    Ok(json!({"session":session,"basePath":dir}))
}

/// 功能：在 Windows 短暂文件占用解除后原子发布目录。入参：待发布目录和最终目录。返回：无。异常：目标已存在、持续占用或其他文件错误。
pub(crate) fn commit(pending: &Path, destination: &Path) -> Result<(), String> {
    for attempt in 0..6 {
        match fs::rename(pending, destination) {
            Ok(()) => return Ok(()),
            Err(error)
                if cfg!(windows)
                    && matches!(error.raw_os_error(), Some(5 | 32 | 33))
                    && attempt < 5
                    && !destination.exists() =>
            {
                // Windows 索引或杀毒扫描可能短暂持有刚写入的资源，重试不会改动最终目录。
                std::thread::sleep(std::time::Duration::from_millis(50 * (attempt + 1)));
            }
            Err(error) => {
                return Err(format!(
                    "{} → {}：{error}",
                    pending.display(),
                    destination.display()
                ))
            }
        }
    }
    Err("快照目录发布重试结束".into())
}
