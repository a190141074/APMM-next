//! 会话记录只发布到固定数据根，拒绝链接和未知格式，保留载荷供明确续做而不自动删除。
use super::*;
use crate::*;
use std::path::Path;

pub(crate) struct Store {
    pub root: PathBuf,
}
/// 所有既存祖先均必须是普通节点，避免目录被 junction 或符号链接重定向。
pub(crate) fn regular(path: &Path) -> Result<(), String> {
    for ancestor in path.ancestors() {
        match fs::symlink_metadata(ancestor) {
            Ok(meta) => {
                let linked = meta.file_type().is_symlink();
                #[cfg(windows)]
                let linked = {
                    use std::os::windows::fs::MetadataExt;
                    linked || meta.file_attributes() & 0x400 != 0
                };
                if linked {
                    return Err("导入会话路径含链接，已保留记录供核对".into());
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => return Err(format!("无法检查会话路径：{error}")),
        }
    }
    Ok(())
}
impl Store {
    /// 文件锁随进程退出自动释放，串行化会话的读取修改与执行，也拒绝另一实例的重复提交。
    pub fn guard(&self) -> Result<fs::File, String> {
        regular(&self.root)?;
        ensure_dir(&self.root).map_err(|e| e.to_string())?;
        let path = self.root.join(".operation.lock");
        regular(&path)?;
        let file = fs::OpenOptions::new()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(path)
            .map_err(|e| e.to_string())?;
        file.try_lock()
            .map_err(|_| "另一个导入会话正在处理，请等待任务结束")?;
        Ok(file)
    }
    pub fn current() -> Self {
        Self {
            root: data_dir().join("import-sessions"),
        }
    }
    pub fn directory(&self, id: &str) -> Result<PathBuf, String> {
        if id.len() != 24
            || !id
                .bytes()
                .all(|c| c.is_ascii_digit() || (b'a'..=b'f').contains(&c))
        {
            return Err("导入会话标识无效".into());
        }
        let directory = self.root.join(id);
        regular(&directory)?;
        Ok(directory)
    }
    pub fn load(&self, id: &str) -> Result<Session, String> {
        let path = self.directory(id)?.join("manifest.json");
        regular(&path)?;
        if fs::metadata(&path).map_err(|e| e.to_string())?.len() > 16 * 1024 * 1024 {
            return Err("导入会话记录过大".into());
        }
        let record: Session = serde_json::from_slice(&fs::read(&path).map_err(|e| e.to_string())?)
            .map_err(|_| "导入会话损坏，已保留原件")?;
        if record.schema != 1 || record.id != id || record.items.len() > 10000 {
            return Err("导入会话版本或身份无效".into());
        }
        if !matches!(
            record.state.as_str(),
            "review" | "committing" | "completed" | "interrupted" | "cancelled"
        ) || record
            .accepted_revision
            .is_some_and(|revision| revision != record.revision)
        {
            return Err("导入会话状态无效".into());
        }
        if let Some(queue) = &record.queue_id {
            self.directory(queue)?;
        }
        let mut ids = HashSet::new();
        for item in &record.items {
            if !ids.insert(&item.id)
                || item.row["id"].as_str() != Some(&item.id)
                || !item.row.is_object()
                || !item.row["meta"].is_object()
                || !matches!(
                    item.phase.as_str(),
                    "review" | "committing" | "completed" | "interrupted" | "failed"
                )
                || (item.phase == "completed"
                    && item.result.as_ref().is_none_or(|r| r["ok"] != true))
            {
                return Err("导入会话条目无效".into());
            }
        }
        Ok(record)
    }
    pub fn save(&self, record: &Session) -> Result<(), String> {
        let dir = self.directory(&record.id)?;
        ensure_dir(&dir).map_err(|e| e.to_string())?;
        let path = dir.join("manifest.json");
        regular(&path)?;
        crate::portable_update::write_json(&path, record)
    }
    pub fn list(&self) -> Result<(Vec<Session>, Vec<String>), String> {
        regular(&self.root)?;
        if !self.root.exists() {
            return Ok((Vec::new(), Vec::new()));
        }
        let mut rows = Vec::new();
        let mut errors = Vec::new();
        for entry in fs::read_dir(&self.root).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            if !entry.file_type().map_err(|e| e.to_string())?.is_dir() {
                continue;
            }
            let id = entry.file_name().to_string_lossy().into_owned();
            let row = match self.load(&id) {
                Ok(row) => row,
                Err(error) => {
                    errors.push(format!("{id}：{error}"));
                    continue;
                }
            };
            if !matches!(row.state.as_str(), "completed" | "cancelled") {
                rows.push(row);
            }
            if rows.len() > 200 {
                return Err("未完成导入会话过多，请先处理已有会话".into());
            }
        }
        rows.sort_by_key(|row| std::cmp::Reverse(row.created_at));
        Ok((rows, errors))
    }
}
