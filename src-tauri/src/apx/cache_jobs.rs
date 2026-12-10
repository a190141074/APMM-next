//! APX 按操作准备必要载荷；安装成功后，其余完整缓存交给可取消的后台任务。
//! 修改日期：2026-12-08。按文件边界归还全局通道，用户操作优先于自动预取。
//! Modified by OpenAI - 2026-12-10。缓存回执只校验载荷，不探测游戏安装目录。
use super::*;

#[derive(Clone, Copy)]
pub(super) enum Scope {
    Install,
    Restore,
    Complete,
}

/// 缓存结果绑定本次清单，只读取缓存文件，不触发安装状态与游戏目录诊断。
pub(super) fn cache_result(platform: &str, manifest: &PluginManifest) -> serde_json::Value {
    let (complete, files, bytes) = cache_manifest_is_complete(platform, manifest);
    let label = plugin_platform_info(platform)
        .map(|info| info.1)
        .unwrap_or(platform);
    serde_json::json!({
        "platform": platform,
        "platformLabel": label,
        "cacheVersion": manifest.version,
        "cacheComplete": complete,
        "cacheFiles": files,
        "cacheBytes": bytes,
    })
}

/// 安装不等待还原原件，完整缓存与导出仍保留补丁和还原两组文件。
pub(super) fn entries(
    manifest: &PluginManifest,
    scope: Scope,
) -> Vec<(&'static str, &PluginFileEntry)> {
    let groups: &[(&str, &Vec<PluginFileEntry>)] = match scope {
        Scope::Install => &[("files", &manifest.files)],
        Scope::Restore => &[("restore", &manifest.restore_files)],
        Scope::Complete => &[
            ("files", &manifest.files),
            ("restore", &manifest.restore_files),
        ],
    };
    groups
        .iter()
        .flat_map(|(kind, items)| {
            items
                .iter()
                .filter(|entry| !is_optional_plugin_metadata(entry))
                .map(move |entry| (*kind, entry))
        })
        .collect()
}

/// 国际服复用国服仓库且不支持安装，不额外下载一份完全相同的预取载荷。
pub(super) fn background_platforms(current: &str) -> Vec<&'static str> {
    let mut platforms: Vec<_> = PLUGIN_PLATFORMS
        .iter()
        .map(|(platform, _, _, _)| *platform)
        .filter(|platform| *platform != "INT_STEAM")
        .collect();
    platforms.sort_by_key(|platform| *platform != current);
    platforms
}

/// 只在安装任务已发布成功终态后调用；缓存失败不会改变已完成的安装结果。
pub(crate) fn schedule(app: &tauri::AppHandle, current: &str) {
    for platform in background_platforms(current) {
        let label = plugin_platform_info(platform)
            .map(|info| info.1)
            .unwrap_or(platform);
        if let Err(error) = crate::task_dispatch::task_execute(
            "apx-prefetch".into(),
            format!("后台缓存 APX · {label}"),
            serde_json::json!({"platform":platform}),
            app.clone(),
        ) {
            write_log(
                "warn",
                "apx.cache",
                &format!("{platform} 后台缓存未排队：{error}"),
                None,
            );
        }
    }
}

/// 每个文件完成后释放全局通道，新的用户操作无需等待其余渠道全部缓存。
pub(crate) async fn run(
    app: tauri::AppHandle,
    id: String,
    platform: String,
    cancel: std::sync::Arc<AtomicBool>,
    lane: std::sync::Arc<tokio::sync::Semaphore>,
) {
    run_with_loader(app, id, platform, cancel, lane, load_plugin_manifest).await;
}

pub(super) async fn run_with_loader<F>(
    app: tauri::AppHandle,
    id: String,
    platform: String,
    cancel: std::sync::Arc<AtomicBool>,
    lane: std::sync::Arc<tokio::sync::Semaphore>,
    load: F,
) where
    F: FnOnce(&str, bool) -> Result<PluginManifest, String> + Send + 'static,
{
    use tauri::Manager;
    let result: Result<serde_json::Value, String> = async {
        let permit = acquire(&app, &id, &cancel, &lane).await?;
        let key = platform.clone();
        let manifest = tauri::async_runtime::spawn_blocking(move || load(&key, true))
            .await
            .map_err(|error| error.to_string())??;
        if manifest.version.trim().is_empty() {
            return Err(format!("{platform} 清单缺少版本号"));
        }
        drop(permit);
        let pending = entries(&manifest, Scope::Complete);
        for (index, (kind, entry)) in pending.iter().enumerate() {
            let permit = acquire(&app, &id, &cancel, &lane).await?;
            app.state::<crate::tasks::TaskManager>().update(
                &app,
                &id,
                "cache",
                &format!("后台缓存 {platform}：{}", entry.relative_path),
                index as f64,
                Some(pending.len() as f64),
            );
            let handle = app.clone();
            let key = platform.clone();
            let version = manifest.version.clone();
            let kind = *kind;
            let entry = (*entry).clone();
            let flag = cancel.clone();
            tauri::async_runtime::spawn_blocking(move || {
                let state = handle.state::<AppState>();
                let _guard = state
                    .apx_cache_busy
                    .lock()
                    .map_err(|_| "APX 缓存锁已损坏")?;
                if flag.load(Ordering::Acquire) {
                    return Err("用户取消后台缓存".into());
                }
                cache_plugin_entry(&key, &version, kind, &entry, &handle, &flag).map(|_| ())
            })
            .await
            .map_err(|error| error.to_string())??;
            drop(permit);
        }
        let _permit = acquire(&app, &id, &cancel, &lane).await?;
        let key = platform.clone();
        let handle = app.clone();
        tauri::async_runtime::spawn_blocking(move || {
            crate::tasks::commit_phase(&handle)?;
            let destination = apx_cache_manifest_path(&key, &manifest.version);
            ensure_dir(destination.parent().ok_or("缓存路径无效")?)
                .map_err(|error| error.to_string())?;
            let bytes = serde_json::to_vec_pretty(&manifest).map_err(|error| error.to_string())?;
            fs::write(destination, bytes).map_err(|error| error.to_string())?;
            Ok(cache_result(&key, &manifest))
        })
        .await
        .map_err(|error| error.to_string())?
    }
    .await;
    app.state::<crate::tasks::TaskManager>()
        .finish(&app, &id, result);
}

/// 先撤销运行态，再归还通道，避免下一任务的进度被归到当前缓存任务。
struct Slot {
    app: tauri::AppHandle,
    id: String,
    _permit: tokio::sync::OwnedSemaphorePermit,
}
impl Drop for Slot {
    fn drop(&mut self) {
        use tauri::Manager;
        self.app
            .state::<crate::tasks::TaskManager>()
            .defer(&self.app, &self.id);
    }
}

async fn acquire(
    app: &tauri::AppHandle,
    id: &str,
    cancel: &AtomicBool,
    lane: &std::sync::Arc<tokio::sync::Semaphore>,
) -> Result<Slot, String> {
    use tauri::Manager;
    loop {
        if cancel.load(Ordering::Acquire) {
            return Err("用户取消后台缓存".into());
        }
        let permit = lane
            .clone()
            .acquire_owned()
            .await
            .map_err(|error| error.to_string())?;
        let manager = app.state::<crate::tasks::TaskManager>();
        if cancel.load(Ordering::Acquire) {
            return Err("用户取消后台缓存".into());
        }
        if manager.background_must_wait(id) {
            drop(permit);
            tokio::time::sleep(std::time::Duration::from_millis(40)).await;
            continue;
        }
        manager.start(app, id);
        return Ok(Slot {
            app: app.clone(),
            id: id.into(),
            _permit: permit,
        });
    }
}
