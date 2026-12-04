//! 更新指针由应用在本地数据目录内交接。历史回执只用于收尾，不能授权执行历史助手。
//! 修改日期：2026-12-04。为旧版交接提供只读路径提示，不在此阶段读取或执行更新计划。
use crate::portable_update::{self, Job};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::ErrorKind,
    path::{Path, PathBuf},
};

#[derive(Deserialize, Serialize)]
struct Pending {
    job: PathBuf,
    #[serde(default)]
    id: Option<String>,
}

fn regular(path: &Path, directory: bool) -> Result<bool, String> {
    let meta = match fs::symlink_metadata(path) {
        Ok(meta) => meta,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok(false),
        Err(e) => return Err(format!("读取更新记录 {} 失败：{e}", path.display())),
    };
    #[cfg(windows)]
    let linked = {
        use std::os::windows::fs::MetadataExt;
        meta.file_attributes() & 0x400 != 0
    };
    #[cfg(not(windows))]
    let linked = meta.file_type().is_symlink();
    let correct_type = if directory {
        meta.is_dir()
    } else {
        meta.is_file()
    };
    if linked || !correct_type {
        return Err(format!("更新记录的文件类型无效：{}", path.display()));
    }
    Ok(true)
}

fn read<T: serde::de::DeserializeOwned>(path: &Path) -> Result<T, String> {
    let bytes = fs::read(path).map_err(|e| format!("读取 {} 失败：{e}", path.display()))?;
    serde_json::from_slice(&bytes).map_err(|e| format!("更新记录 {} 无效：{e}", path.display()))
}

/// 只读本安装的更新指针，不创建锁或目录；提示不能替代恢复阶段的完整计划校验。
pub(crate) fn startup_job_hint(data: &Path) -> Result<Option<PathBuf>, String> {
    let directory = data.join("updates");
    if !regular(&directory, true)? {
        return Ok(None);
    }
    let path = directory.join("pending.json");
    if !regular(&path, false)? {
        return Ok(None);
    }
    read::<Pending>(&path).map(|pending| Some(pending.job))
}

fn terminal(status: &str) -> bool {
    matches!(
        status,
        "complete" | "rolled-back" | "failed-before-apply" | "installer-failed" | "launch-failed"
    )
}

fn named_uuid(name: &str, prefix: &str, suffix: &str) -> bool {
    name.strip_prefix(prefix)
        .and_then(|rest| rest.strip_suffix(suffix))
        .is_some_and(|id| uuid::Uuid::parse_str(id).is_ok())
}

fn same_local_path(record: &Path, current: &Path) -> bool {
    record == current || current.canonicalize().is_ok_and(|p| p == record)
}

/// 同一安装的启动进程、页面请求和安装交接通过文件锁协调，进程退出自动释放。
pub(crate) struct Records<'a> {
    data: &'a Path,
    directory: PathBuf,
    _lock: fs::File,
}

impl<'a> Records<'a> {
    pub(crate) fn open(data: &'a Path, create: bool) -> Result<Option<Self>, String> {
        let directory = data.join("updates");
        if !regular(&directory, true)? {
            if !create {
                return Ok(None);
            }
            fs::create_dir_all(&directory).map_err(|e| e.to_string())?;
        }
        let path = directory.join("records.lock");
        regular(&path, false)?;
        let lock = fs::File::options()
            .read(true)
            .write(true)
            .create(true)
            .truncate(false)
            .open(&path)
            .map_err(|e| format!("打开更新记录锁失败：{e}"))?;
        lock.lock().map_err(|e| format!("锁定更新记录失败：{e}"))?;
        Ok(Some(Self {
            data,
            directory,
            _lock: lock,
        }))
    }

    fn journal(&self) -> PathBuf {
        self.directory.join("pending.json")
    }

    fn recorded(&self) -> Result<Option<Pending>, String> {
        let pointer = self.journal();
        if !regular(&pointer, false)? {
            return Ok(None);
        }
        read(&pointer).map(Some)
    }

    pub(crate) fn publish(&self, path: &Path, job: &Job) -> Result<(), String> {
        if self.recorded()?.is_some() {
            return Err("上一次更新交接尚未完成，请先核对更新记录".into());
        }
        let previous = self.directory.join("last-result.json");
        if regular(&previous, false)? {
            fs::rename(
                previous,
                self.directory
                    .join(format!("result-unread-{}.json", uuid::Uuid::new_v4())),
            )
            .map_err(|e| e.to_string())?;
        }
        portable_update::write_json(
            &self.journal(),
            &Pending {
                job: path.into(),
                id: Some(job.id.clone()),
            },
        )
    }

    /// 旧请求失败后只撤回自身仍在使用的指针。
    pub(crate) fn withdraw(&self, path: &Path, id: &str) -> Result<(), String> {
        if self
            .recorded()?
            .is_some_and(|p| p.job == path && p.id.as_deref() == Some(id))
        {
            fs::remove_file(self.journal()).map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    fn belongs(
        &self,
        job: &Job,
        pending: &Pending,
        parent: &Path,
        install: &Path,
        kind: &str,
    ) -> bool {
        job.schema == 1
            && job.kind == kind
            && uuid::Uuid::parse_str(&job.id).is_ok()
            && pending.id.as_ref().is_none_or(|id| id == &job.id)
            && semver::Version::parse(job.version.trim_start_matches('v')).is_ok()
            && job.source == parent.join("payload")
            && job.backup == parent.join("backup")
            && same_local_path(&job.destination, install)
            && same_local_path(&job.data(), self.data)
    }

    fn has_receipt(
        &self,
        pending: &Pending,
        parent: &Path,
        install: &Path,
        kind: &str,
        current: Option<&Job>,
    ) -> Result<bool, String> {
        for entry in fs::read_dir(&self.directory).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            let name = entry.file_name();
            let name = name.to_string_lossy();
            if name != "last-result.json"
                && !named_uuid(&name, "result-read-", ".json")
                && !named_uuid(&name, "result-unread-", ".json")
                && !named_uuid(&name, "result-previous-", ".json")
            {
                continue;
            }
            if !entry.file_type().map_err(|e| e.to_string())?.is_file() {
                continue;
            }
            let path = entry.path();
            if !regular(&path, false)? {
                continue;
            }
            // 桥接版提示没有任务身份，其他安装或损坏的历史记录也不能给当前指针作证。
            let bytes =
                fs::read(&path).map_err(|e| format!("读取回执 {} 失败：{e}", path.display()))?;
            if let Ok(job) = serde_json::from_slice::<Job>(&bytes) {
                if terminal(&job.status)
                    && self.belongs(&job, pending, parent, install, kind)
                    && current.is_none_or(|c| {
                        c.id == job.id && c.version == job.version && c.status == job.status
                    })
                {
                    return Ok(true);
                }
            }
        }
        Ok(false)
    }

    /// 已完成且有回执的任务只移除本地指针；活动任务必须通过当前工作根的完整计划验证。
    pub(crate) fn resolve(
        &self,
        install: &Path,
        kind: &str,
    ) -> Result<Option<(PathBuf, Job)>, String> {
        let Some(pending) = self.recorded()? else {
            return Ok(None);
        };
        let path = &pending.job;
        let parent = path.parent().ok_or("更新计划缺少暂存目录")?;
        let name = parent.file_name().and_then(|v| v.to_str()).unwrap_or("");
        if !path.is_absolute()
            || path
                .components()
                .any(|c| c == std::path::Component::ParentDir)
            || path.file_name() != Some("job.json".as_ref())
            || !named_uuid(name, "application-update-", "")
            || parent.parent().and_then(Path::file_name) != Some("staging".as_ref())
        {
            return Err("更新计划路径不符合更新交接记录".into());
        }
        let stage = crate::staging::root();
        let in_stage = parent.parent().is_some_and(|p| same_local_path(p, &stage));
        // 历史暂存根即使仍存在，也不读取或运行其中的计划和助手。
        let current: Option<Job> = if in_stage
            && regular(&stage, true)?
            && regular(parent, true)?
            && regular(path, false)?
        {
            Some(read(path)?)
        } else {
            None
        };
        if let Some(job) = &current {
            if !self.belongs(job, &pending, parent, install, kind) {
                return Err("更新计划与当前安装或任务身份不匹配".into());
            }
        }
        if current.as_ref().is_none_or(|job| terminal(&job.status))
            && self.has_receipt(&pending, parent, install, kind, current.as_ref())?
        {
            fs::remove_file(self.journal()).map_err(|e| format!("完成更新记录收尾失败：{e}"))?;
            return Ok(None);
        }
        if current.is_none() {
            return Err(
                "找不到当前暂存根内的更新计划，也没有匹配的终态回执。已保留更新记录。".into(),
            );
        }
        let job = portable_update::load_job(path)?;
        if !self.belongs(&job, &pending, parent, install, kind) {
            return Err("更新计划身份已改变".into());
        }
        Ok(Some((pending.job, job)))
    }

    pub(crate) fn claim(&self) -> Result<serde_json::Value, String> {
        let incoming = self.directory.join("last-result.json");
        let path = if regular(&incoming, false)? {
            // 助手可在另一个进程发布结果。先确认源记录可读，再领取实际移动到手的文件。
            read::<serde_json::Value>(&incoming)?;
            let ticket = self
                .directory
                .join(format!("result-unread-{}.json", uuid::Uuid::new_v4()));
            fs::rename(incoming, &ticket).map_err(|e| format!("领取更新结果失败：{e}"))?;
            ticket
        } else {
            let mut tickets = vec![];
            for entry in fs::read_dir(&self.directory).map_err(|e| e.to_string())? {
                let entry = entry.map_err(|e| e.to_string())?;
                if named_uuid(
                    &entry.file_name().to_string_lossy(),
                    "result-unread-",
                    ".json",
                ) && regular(&entry.path(), false)?
                {
                    tickets.push(entry.path());
                }
            }
            let Some(ticket) = tickets.into_iter().min() else {
                return Ok(serde_json::Value::Null);
            };
            ticket
        };
        let result = read(&path)?;
        let consumed = self
            .directory
            .join(format!("result-read-{}.json", uuid::Uuid::new_v4()));
        fs::rename(path, consumed).map_err(|e| format!("领取更新结果失败：{e}"))?;
        Ok(result)
    }
}

#[cfg(test)]
#[path = "../../../test/rust/updates/pending_tests.rs"]
mod tests;
