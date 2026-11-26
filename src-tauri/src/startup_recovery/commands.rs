//! 最小恢复壳的专用只读命令；不加载工作区、设置、任务历史或普通库。
use super::{paths, preflight, StartupRecoveryRuntime, StartupRecoveryState};
use crate::*;

#[tauri::command]
pub(crate) fn startup_recovery_status(
    state: tauri::State<'_, StartupRecoveryRuntime>,
) -> StartupRecoveryState {
    state.status()
}

/// 修复后的故障进程仍要求重启，避免跳过正常启动恢复和迁移顺序。
#[tauri::command]
pub(crate) async fn startup_recovery_retry(
    state: tauri::State<'_, StartupRecoveryRuntime>,
) -> Result<StartupRecoveryState, String> {
    Ok(state.retry_at(&data_dir()))
}

/// 来源由用户选择，目标始终绑定当前数据根；阻塞读与摘要校验移出 IPC 线程。
#[tauri::command(rename_all = "camelCase")]
pub(crate) async fn startup_recovery_preflight(
    source: String,
) -> Result<preflight::RecoveryPreflight, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let target = data_dir();
        preflight::preflight_at(Path::new(&source), &target, paths::available_space(&target))
    })
    .await
    .map_err(|error| format!("恢复预检线程失败：{error}"))
}

/// 仅允许后端固定的目录类别，拒绝链接和缺失目录，不创建恢复材料。
#[tauri::command(rename_all = "camelCase")]
pub(crate) async fn startup_recovery_reveal(category: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let root = data_dir();
        let path = match category.as_str() {
            "data" => root,
            "logs" => root.join("logs"),
            _ => return Err("未知启动恢复位置".into()),
        };
        let (path, _) = paths::root(&path)?;
        #[cfg(windows)]
        let mut command = std::process::Command::new("explorer.exe");
        #[cfg(target_os = "macos")]
        let mut command = std::process::Command::new("open");
        #[cfg(not(any(windows, target_os = "macos")))]
        let mut command = std::process::Command::new("xdg-open");
        command
            .arg(path)
            .spawn()
            .map_err(|error| format!("无法打开启动恢复位置：{error}"))?;
        Ok(())
    })
    .await
    .map_err(|error| format!("打开启动恢复位置线程失败：{error}"))?
}
