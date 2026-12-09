//! 长任务统一所有权；快照修订号、排队、重试和取消不依赖页面生命周期。
//! 修改日期：2026-11-27。资产部分完成保留逐项结果，并只重试原选择中的失败图片。
//! 修改日期：2026-12-08。后台缓存复用任务身份并在文件边界让位，去重与优先级沿用同一任务锁。
//! Modified by OpenAI - 2026-12-09。相似扫描使用独立只读通道，逐项回收保留取消与部分结果。
use crate::dto::TaskSnapshot;
use serde_json::Value;
use std::{
    collections::{BTreeMap, BTreeSet},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};
use tauri::{Emitter, Listener, Manager};

struct Entry {
    snapshot: TaskSnapshot,
    cancel: Arc<AtomicBool>,
    args: Option<Value>,
    pause: bool,
}
pub struct TaskManager {
    entries: Mutex<BTreeMap<String, Entry>>,
    pub lane: Arc<tokio::sync::Semaphore>,
    pub scan_lane: Arc<tokio::sync::Semaphore>,
}
impl Default for TaskManager {
    fn default() -> Self {
        Self {
            entries: Mutex::new(BTreeMap::new()),
            lane: Arc::new(tokio::sync::Semaphore::new(1)),
            scan_lane: Arc::new(tokio::sync::Semaphore::new(1)),
        }
    }
}
impl TaskManager {
    /// 取消请求与进入提交共用同一把锁，已经被接受的取消不能被随后提交覆盖。
    fn enter_commit(&self) -> Result<Option<TaskSnapshot>, String> {
        let mut entries = self.entries.lock().unwrap();
        let Some(entry) = entries.values_mut().find(|entry| {
            entry.snapshot.status == "running" && entry.snapshot.kind != "candidate-similarity-scan"
        }) else {
            return Ok(None);
        };
        if entry.cancel.load(Ordering::Acquire) {
            return Err("任务已取消，尚未提交的修改已放弃".into());
        }
        entry.snapshot.can_cancel = false;
        entry.snapshot.phase = "commit".into();
        entry.snapshot.revision += 1;
        Ok(Some(entry.snapshot.clone()))
    }
    pub fn restore() -> Self {
        let manager = Self::default();
        match crate::task_history::load(&crate::data_dir().join("tasks/history.json")) {
            Ok(records) => {
                let mut entries = manager.entries.lock().unwrap();
                for record in records {
                    entries.insert(
                        record.snapshot.id.clone(),
                        Entry {
                            snapshot: record.snapshot,
                            args: record.args,
                            cancel: Arc::new(AtomicBool::new(false)),
                            pause: false,
                        },
                    );
                }
            }
            Err(error) => crate::write_log("error", "tasks.restore", &error, None),
        }
        manager
    }
    fn persist(&self) {
        let entries = self.entries.lock().unwrap();
        let records: Vec<_> = entries
            .values()
            .rev()
            .take(200)
            .map(|entry| crate::task_history::Record {
                snapshot: entry.snapshot.clone(),
                args: entry
                    .args
                    .as_ref()
                    .and_then(|a| crate::task_history::retry_args(&entry.snapshot.kind, a)),
            })
            .collect();
        if let Err(error) = crate::portable_update::write_json(
            &crate::data_dir().join("tasks/history.json"),
            &records,
        ) {
            crate::write_log("error", "tasks.persist", &error, None);
        }
    }
    /// 自动预取复用同渠道尚未结束的缓存任务，避免连续安装生成重复下载。
    pub fn begin(&self, title: &str, kind: &str, args: Value) -> (String, Arc<AtomicBool>, bool) {
        let mut entries = self.entries.lock().unwrap();
        if kind == "apx-prefetch" {
            if let Some((id, entry)) = entries.iter().find(|(_, entry)| {
                matches!(entry.snapshot.kind.as_str(), "apx-cache" | "apx-prefetch")
                    && matches!(entry.snapshot.status.as_str(), "queued" | "running")
                    && !entry.cancel.load(Ordering::Acquire)
                    && entry
                        .args
                        .as_ref()
                        .and_then(|value| value["platform"].as_str())
                        == args["platform"].as_str()
            }) {
                return (id.clone(), entry.cancel.clone(), false);
            }
        }
        let id = format!("{:020}-{}", crate::unix_now(), uuid::Uuid::new_v4());
        let cancel = Arc::new(AtomicBool::new(false));
        let task = TaskSnapshot {
            id: id.clone(),
            title: title.into(),
            kind: kind.into(),
            status: "queued".into(),
            phase: "prepare".into(),
            message: "等待前面的任务结束".into(),
            done: 0.,
            total: None,
            speed: None,
            revision: 1,
            workspace_revision: None,
            can_cancel: true,
            can_retry: false,
            result: None,
        };
        entries.insert(
            id.clone(),
            Entry {
                snapshot: task,
                cancel: cancel.clone(),
                args: Some(args),
                pause: false,
            },
        );
        drop(entries);
        self.persist();
        (id, cancel, true)
    }
    /// 自动缓存让位所有已排队的用户操作；当前正在运行的任务仍沿原通道串行完成。
    pub(crate) fn background_must_wait(&self, id: &str) -> bool {
        let entries = self.entries.lock().unwrap();
        if !entries
            .get(id)
            .map(|entry| entry.snapshot.kind == "apx-prefetch")
            .unwrap_or(false)
        {
            return false;
        }
        entries.values().any(|entry| {
            entry.snapshot.status == "queued"
                && entry.snapshot.kind != "apx-prefetch"
                && entry.snapshot.kind != "candidate-similarity-scan"
                && !entry.cancel.load(Ordering::Acquire)
        })
    }
    /// 目录后台观察在文件边界检查前台写任务，独立只读查重和自动缓存不触发让位。
    pub(crate) fn foreground_waiting(&self) -> bool {
        self.entries.lock().unwrap().values().any(|entry| {
            matches!(entry.snapshot.status.as_str(), "queued" | "running")
                && !matches!(
                    entry.snapshot.kind.as_str(),
                    "candidate-similarity-scan" | "apx-prefetch"
                )
                && !entry.cancel.load(Ordering::Acquire)
        })
    }
    pub fn start(&self, app: &tauri::AppHandle, id: &str) {
        let snapshot = {
            let mut entries = self.entries.lock().unwrap();
            let entry = entries.get_mut(id).unwrap();
            entry.snapshot.status = "running".into();
            entry.snapshot.message = "准备中".into();
            entry.snapshot.revision += 1;
            entry.snapshot.can_cancel =
                !matches!(entry.snapshot.kind.as_str(), "workshop-uninstall");
            entry.snapshot.clone()
        };
        self.persist();
        let _ = app.emit("task-progress", snapshot);
    }
    /// 后台缓存只在文件边界让出通道；保留任务身份、取消标记和进度。
    pub(crate) fn defer(&self, app: &tauri::AppHandle, id: &str) {
        let snapshot = {
            let mut entries = self.entries.lock().unwrap();
            let entry = entries.get_mut(id).unwrap();
            entry.snapshot.status = "queued".into();
            entry.snapshot.message = "后台缓存等待空闲通道，用户操作优先".into();
            entry.snapshot.revision += 1;
            entry.snapshot.clone()
        };
        self.persist();
        let _ = app.emit("task-progress", snapshot);
    }
    /// 终态通知与轮询都携带同一修订号，用于核对展示端是否收到之前发布的行增量。
    pub(crate) fn record_workspace_revision(&self, id: &str, revision: u32) {
        if let Some(entry) = self.entries.lock().unwrap().get_mut(id) {
            entry.snapshot.workspace_revision = Some(revision);
        }
    }
    /// 后续提交没有可用行增量时撤销旧凭据，终态必须回补完整快照。
    pub(crate) fn invalidate_workspace_revision(&self, id: &str) {
        if let Some(entry) = self.entries.lock().unwrap().get_mut(id) {
            entry.snapshot.workspace_revision = None;
        }
    }
    pub fn update(
        &self,
        app: &tauri::AppHandle,
        id: &str,
        phase: &str,
        message: &str,
        done: f64,
        total: Option<f64>,
    ) {
        let snapshot = {
            let mut entries = self.entries.lock().unwrap();
            entries.get_mut(id).map(|entry| {
                let s = &mut entry.snapshot;
                s.phase = phase.into();
                s.message = message.into();
                s.done = done;
                s.total = total;
                s.revision += 1;
                s.clone()
            })
        };
        if let Some(s) = snapshot {
            let _ = app.emit("task-progress", s);
        }
    }
    pub fn current(&self) -> Option<(String, Arc<AtomicBool>)> {
        self.entries
            .lock()
            .unwrap()
            .iter()
            .find(|(_, e)| {
                e.snapshot.status == "running" && e.snapshot.kind != "candidate-similarity-scan"
            })
            .map(|(id, e)| (id.clone(), e.cancel.clone()))
    }
    pub fn download_progress(&self, app: &tauri::AppHandle, done: u64, total: u64, speed: f64) {
        if let Some((id, _)) = self.current() {
            if let Some(e) = self.entries.lock().unwrap().get_mut(&id) {
                e.snapshot.speed = Some(speed);
            }
            self.update(
                app,
                &id,
                "download",
                "正在下载并校验",
                done as f64,
                Some(total as f64),
            );
        }
    }
    pub fn finish(&self, app: &tauri::AppHandle, id: &str, result: Result<Value, String>) {
        let snapshot = {
            let mut entries = self.entries.lock().unwrap();
            let entry = entries.get_mut(id).unwrap();
            let s = &mut entry.snapshot;
            match result {
                Ok(v) => complete_success(s, v),
                Err(e) => {
                    s.status = if entry.pause {
                        "paused"
                    } else if entry.cancel.load(Ordering::Relaxed) {
                        "cancelled"
                    } else {
                        "failed"
                    }
                    .into();
                    s.message = e;
                }
            }
            s.can_cancel = false;
            s.can_retry = entry.args.is_some()
                && s.kind != "candidate-similarity-clean"
                && matches!(s.status.as_str(), "failed" | "cancelled" | "paused");
            s.revision += 1;
            s.clone()
        };
        self.persist();
        let _ = app.emit("task-progress", snapshot);
    }
    pub fn active(&self) -> bool {
        self.entries
            .lock()
            .unwrap()
            .values()
            .any(|e| matches!(e.snapshot.status.as_str(), "queued" | "running"))
    }
}

/// 资产任务可以提交有效子集；部分失败保留诊断，但不能显示为全部完成。
fn complete_success(snapshot: &mut TaskSnapshot, value: Value) {
    if matches!(
        snapshot.kind.as_str(),
        "candidate-similarity-scan" | "candidate-similarity-clean"
    ) && value["status"].as_str() == Some("cancelled")
    {
        snapshot.status = "cancelled".into();
        snapshot.phase = "cancelled".into();
        snapshot.message = "任务已取消，已完成项和诊断保留；清理请重新审查。".into();
    } else if matches!(
        snapshot.kind.as_str(),
        "aux-run" | "aux-export" | "candidate-similarity-clean"
    ) && value["status"].as_str() == Some("partial")
    {
        snapshot.status = "failed".into();
        snapshot.phase = "partial".into();
        snapshot.message = value["message"]
            .as_str()
            .unwrap_or("部分资源未完成，成功项已保留；请查看诊断并重试失败项。")
            .into();
    } else {
        snapshot.status = "completed".into();
        snapshot.message = "已完成".into();
    }
    snapshot.result = Some(value);
}

/// 只裁决顶层资产任务的完成状态；不能用于导出内部提取，以免提前关闭导出的取消入口。
pub(crate) fn complete_asset_run(
    report: Value,
    enter_commit: impl FnOnce() -> Result<(), String>,
) -> Result<Value, String> {
    enter_commit().map_err(|_| {
        "资产任务已取消；插件已提交的内容会保留，请刷新工作台核对索引和原图。".to_string()
    })?;
    Ok(report)
}

/// 兼容插件的逐项 errors，并只在原选择内缩小重试范围，保留来源指纹和其他参数。
fn asset_retry_args(kind: &str, mut args: Value, result: Option<&Value>) -> Value {
    if kind == "aux-run" && args["command"].as_str() == Some("extract-scope") {
        if let Some(report) =
            result.filter(|report| report["catalogFingerprint"].as_str().is_some())
        {
            let failed: BTreeSet<_> = report["errors"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|item| item["id"].as_str())
                .collect();
            let ids: BTreeSet<_> = report["selectedIds"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
                .filter(|id| failed.contains(id))
                .collect();
            if !ids.is_empty() {
                args["command"] = serde_json::json!("extract-selection");
                args["ids"] = serde_json::json!(ids);
                args["catalogFingerprint"] = report["catalogFingerprint"].clone();
            }
        }
        return args;
    }
    let selected = kind == "aux-export"
        || (kind == "aux-run" && args["command"].as_str() == Some("extract-selection"));
    let Some(report) = result.filter(|_| selected) else {
        return args;
    };
    let failed: BTreeSet<_> =
        if let Some(ids) = report["failedIds"].as_array().filter(|ids| !ids.is_empty()) {
            ids.iter().filter_map(Value::as_str).collect()
        } else {
            report["errors"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|error| error["id"].as_str())
                .collect()
        };
    let mut seen = BTreeSet::new();
    let retry: Vec<_> = args["ids"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .filter(|id| failed.contains(id) && seen.insert(*id))
        .map(|id| Value::String(id.to_string()))
        .collect();
    // 只有派生图集失败时，保留原导出请求重新解析关联，不能接受报告扩大的显式选择。
    if !retry.is_empty() {
        args["ids"] = Value::Array(retry);
    }
    args
}
/// 旧命令可直接调用；仅在统一任务上下文存在时检查取消信号。
pub fn cancellation(app: &tauri::AppHandle) -> Option<Arc<AtomicBool>> {
    app.try_state::<TaskManager>()
        .and_then(|s| s.current().map(|(_, flag)| flag))
}
pub fn checkpoint(app: &tauri::AppHandle) -> Result<(), String> {
    if cancellation(app).is_some_and(|f| f.load(Ordering::Acquire)) {
        return Err("任务已取消，尚未提交的修改已放弃".into());
    }
    Ok(())
}
/// 在同一任务锁内完成最后取消检查并进入提交区间，前端同步禁用取消。
pub fn commit_phase(app: &tauri::AppHandle) -> Result<(), String> {
    if let Some(state) = app.try_state::<TaskManager>() {
        if let Some(snapshot) = state.enter_commit()? {
            let _ = app.emit("task-progress", snapshot);
        }
    }
    Ok(())
}
/// 逐项会话或回收已保存提交事实后才重新开放取消，正在发布的单项始终不能被打断。
pub(crate) fn item_boundary(app: &tauri::AppHandle) {
    let Some(manager) = app.try_state::<TaskManager>() else {
        return;
    };
    let snapshot = {
        let mut entries = manager.entries.lock().unwrap();
        entries
            .values_mut()
            .find(|e| {
                e.snapshot.status == "running"
                    && matches!(
                        e.snapshot.kind.as_str(),
                        "import-session" | "candidate-similarity-clean"
                    )
            })
            .map(|entry| {
                entry.snapshot.can_cancel = true;
                entry.snapshot.phase = "between-items".into();
                entry.snapshot.revision += 1;
                entry.snapshot.clone()
            })
    };
    if let Some(snapshot) = snapshot {
        let _ = app.emit("task-progress", snapshot);
    }
}
fn cancel_entry(entry: &mut Entry) -> Result<(), String> {
    if !entry.snapshot.can_cancel {
        return Err("当前任务已结束或正在不可取消的提交阶段".into());
    }
    entry.cancel.store(true, Ordering::Release);
    Ok(())
}
#[tauri::command]
pub fn tasks_list(state: tauri::State<TaskManager>) -> Vec<TaskSnapshot> {
    state
        .entries
        .lock()
        .unwrap()
        .values()
        .map(|e| e.snapshot.clone())
        .collect()
}
#[tauri::command]
pub fn task_cancel(id: String, app: tauri::AppHandle) -> Result<(), String> {
    let state = app.state::<TaskManager>();
    let mut entries = state.entries.lock().unwrap();
    let e = entries.get_mut(&id).ok_or("任务不存在")?;
    cancel_entry(e)?;
    if e.snapshot.status == "running" {
        let legacy = app.state::<crate::AppState>();
        match e.snapshot.kind.as_str() {
            "preview" => legacy.preview_cancel.store(true, Ordering::Release),
            "apx-install" | "apx-restore" | "apx-cache" | "apx-prefetch" | "apx-export" => {
                legacy.plugin_cancel.store(true, Ordering::Release)
            }
            "update-download" => legacy.update_cancel.store(true, Ordering::Release),
            _ => {}
        }
    }
    Ok(())
}
#[tauri::command]
pub fn task_pause(id: String, app: tauri::AppHandle) -> Result<(), String> {
    {
        let state = app.state::<TaskManager>();
        let mut entries = state.entries.lock().unwrap();
        let e = entries.get_mut(&id).ok_or("任务不存在")?;
        if !matches!(
            e.snapshot.kind.as_str(),
            "preview" | "apx-cache" | "apx-prefetch" | "update-download" | "aux-install"
        ) {
            return Err("此任务不支持暂停".into());
        }
        e.pause = true;
    }
    task_cancel(id, app)
}
#[tauri::command]
pub fn task_retry(id: String, app: tauri::AppHandle) -> Result<String, String> {
    let (kind, title, args) = {
        let state = app.state::<TaskManager>();
        let entries = state.entries.lock().unwrap();
        let e = entries.get(&id).ok_or("任务不存在")?;
        if !matches!(
            e.snapshot.status.as_str(),
            "failed" | "cancelled" | "paused"
        ) {
            return Err("只可重试已停止的任务".into());
        }
        (
            e.snapshot.kind.clone(),
            e.snapshot.title.clone(),
            asset_retry_args(
                &e.snapshot.kind,
                e.args
                    .clone()
                    .ok_or("此任务的密码或临时队列未保存，请重新打开导入或导出窗口")?,
                e.snapshot.result.as_ref(),
            ),
        )
    };
    crate::task_dispatch::task_execute(kind, title, args, app)
}
pub fn bridge(app: &tauri::AppHandle) {
    for event in [
        "mod-scan-progress",
        "preview-progress",
        "plugin-progress",
        "workshop-progress",
        "package-progress",
        "app-update-progress",
    ] {
        let handle = app.clone();
        app.listen(event, move |e| {
            if let (Ok(v), Some((id, _))) = (
                serde_json::from_str::<Value>(e.payload()),
                handle.state::<TaskManager>().current(),
            ) {
                let done = v["done"]
                    .as_f64()
                    .or(v["downloaded"].as_f64())
                    .or(v["percent"].as_f64())
                    .unwrap_or(0.);
                let total = v["total"]
                    .as_f64()
                    .or_else(|| v["percent"].as_f64().map(|_| 100.));
                handle.state::<TaskManager>().update(
                    &handle,
                    &id,
                    v["phase"].as_str().unwrap_or("working"),
                    v["message"].as_str().unwrap_or("处理中"),
                    done,
                    total,
                );
            }
        });
    }
}

#[cfg(test)]
#[path = "../../test/rust/tasks/asset_result_tests.rs"]
mod asset_result_tests;
#[cfg(test)]
#[path = "../../test/rust/tasks/background_tests.rs"]
mod background_tests;
#[cfg(test)]
#[path = "../../test/rust/tasks/commit_tests.rs"]
mod commit_tests;
