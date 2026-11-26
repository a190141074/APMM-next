//! 启动故障保留原始数据，恢复入口不依赖正常工作区加载。
use crate::*;
use std::time::{SystemTime, UNIX_EPOCH};
use ts_rs::TS;
pub(crate) mod commands;
mod paths;
pub(crate) mod preflight;

#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub(crate) struct StartupRecoveryState {
    pub ready: bool,
    pub data_root: String,
    pub issues: Vec<String>,
    pub index_state: String,
    #[ts(type = "number")]
    pub checked_at: u64,
}

/// 故障进程只允许重新检查；未执行过正常初始化时必须重启后才能解闸。
pub(crate) struct StartupRecoveryRuntime {
    state: Mutex<StartupRecoveryState>,
    initialized: bool,
}

impl StartupRecoveryRuntime {
    pub(crate) fn new(state: StartupRecoveryState) -> Self {
        Self {
            initialized: state.ready,
            state: Mutex::new(state),
        }
    }

    pub(crate) fn status(&self) -> StartupRecoveryState {
        self.state
            .lock()
            .unwrap_or_else(|value| value.into_inner())
            .clone()
    }

    pub(crate) fn allowed(&self, command: &str) -> bool {
        allowed_for(self.status().ready, command)
    }

    pub(crate) fn retry_at(&self, data: &Path) -> StartupRecoveryState {
        let mut next = inspect_at(data);
        if next.ready && !self.initialized {
            next.ready = false;
            next.index_state = "restart-required".into();
            next.issues
                .push("启动预检已通过，请退出并重新启动应用完成恢复".into());
        }
        *self.state.lock().unwrap_or_else(|value| value.into_inner()) = next.clone();
        next
    }
}

/// 先检查原索引再执行恢复和初始化，失败时保留材料并返回故障壳状态。
pub(crate) fn inspect_before(
    data: &Path,
    initialize: impl FnOnce() -> Result<(), String>,
) -> StartupRecoveryState {
    let state = inspect_at(data);
    if !state.ready {
        return state;
    }
    if let Err(error) = initialize() {
        return StartupRecoveryState {
            ready: false,
            index_state: "recovery-required".into(),
            issues: vec![error],
            ..state
        };
    }
    inspect_at(data)
}

pub(crate) fn inspect_at(data: &Path) -> StartupRecoveryState {
    let checked_at = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|value| value.as_secs())
        .unwrap_or_default();
    let path = data.join("library.json");
    let mut state = StartupRecoveryState {
        ready: true,
        data_root: data.to_string_lossy().into_owned(),
        issues: Vec::new(),
        index_state: "ready".to_owned(),
        checked_at,
    };
    if let Err(error) = paths::regular(&path) {
        state.ready = false;
        state.index_state = "unavailable".into();
        state.issues.push(error);
        return state;
    }

    let raw = match std::fs::read_to_string(&path) {
        Ok(raw) => raw,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            state.index_state = "missing".to_owned();
            return state;
        }
        Err(error) => {
            state.ready = false;
            state.index_state = "unavailable".to_owned();
            state.issues.push(format!("无法读取资源索引：{error}"));
            return state;
        }
    };

    let value: serde_json::Value = match serde_json::from_str(&raw) {
        Ok(value) => value,
        Err(error) => {
            state.ready = false;
            state.index_state = "corrupt".to_owned();
            state
                .issues
                .push(format!("资源索引损坏，已保留原文件：{error}"));
            return state;
        }
    };
    let version = match value.get("version") {
        None => 0,
        Some(value) => match value.as_u64() {
            Some(version) => version,
            None => {
                state.ready = false;
                state.index_state = "corrupt".to_owned();
                state
                    .issues
                    .push("资源索引版本号无效，已保留原文件".to_owned());
                return state;
            }
        },
    };
    if version > crate::library::CURRENT_SCHEMA as u64 {
        state.ready = false;
        state.index_state = "future".to_owned();
        state.issues.push(format!(
            "资源索引版本 {version} 高于当前支持版本，已保留原文件"
        ));
        return state;
    }
    if let Err(error) = serde_json::from_value::<crate::Library>(value) {
        state.ready = false;
        state.index_state = "corrupt".to_owned();
        state
            .issues
            .push(format!("资源索引结构无效，已保留原文件：{error}"));
    }
    state
}

pub(crate) fn allowed_for(ready: bool, command: &str) -> bool {
    ready
        || matches!(
            command,
            "startup_recovery_status"
                | "startup_recovery_retry"
                | "startup_recovery_preflight"
                | "startup_recovery_reveal"
        )
        || matches!(command, "plugin:dialog|open" | "plugin:window|close")
}

#[cfg(test)]
#[path = "../../test/rust/startup_recovery/tests.rs"]
mod tests;

#[cfg(test)]
#[path = "../../test/rust/startup_recovery/preflight_tests.rs"]
mod preflight_tests;
