//! 修改日期：2026-11-27。启动先核对索引，恢复失败时保留最小只读故障壳。
//! 修改日期：2026-12-04。旧版更新指针只用于 TEMP 候选消歧，后续仍完整核对活动计划。
//! 修改记录：a190141074 于 2026-12-13 增加启动时的主安装位置登记。
use std::fs;
use std::path::Path;
use std::sync::{atomic::AtomicBool, Arc, Mutex};
use tauri::Manager;

use crate::{migrate_vault, mime_of, not_found, percent_decode, AppState};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run<F>(handler: F)
where
    F: Fn(tauri::ipc::Invoke<tauri::Wry>) -> bool + Send + Sync + 'static,
{
    crate::installation::remember_primary_install();
    // 便携版浏览器资料留在程序数据目录；临时文件和子进程共用系统临时目录下的应用根。
    if std::env::var_os("WEBVIEW2_USER_DATA_FOLDER").is_none() {
        std::env::set_var(
            "WEBVIEW2_USER_DATA_FOLDER",
            crate::data_dir().join("webview"),
        );
    }
    // 这里只读指针；损坏记录仍由随后持锁执行的标准恢复流程报告并保留。
    let pending_job = crate::updates::pending::startup_job_hint(&crate::data_dir())
        .ok()
        .flatten();
    let work_root = crate::staging::initialize_work_root(pending_job.as_deref());
    let temp = work_root.join("temp");
    if fs::create_dir_all(&temp).is_ok() {
        std::env::set_var("TEMP", &temp);
        std::env::set_var("TMP", &temp);
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(directory) = exe.parent() {
            if let Err(error) =
                crate::update_bootstrap::finish(directory, env!("CARGO_PKG_VERSION"))
            {
                crate::write_log("error", "update.bootstrap", &error, None);
                eprintln!("{error}");
                return;
            }
        }
    }
    match crate::updates::recover_at_startup() {
        Ok(true) => return,
        Err(error) => crate::write_log("error", "update.recovery", &error, None),
        _ => {}
    }
    let data = crate::data_dir();
    let startup = crate::startup_recovery::inspect_before(&data, || {
        crate::migration_journal::recover(&data)
            .map_err(|error| format!("旧库迁移恢复需要核对：{error}"))?;
        crate::resource_journal::recover(&data)
            .map_err(|error| format!("资源事务恢复需要核对：{error}"))?;
        // 回收凭据必须先于任何 Vault 布局迁移核对，不能先加载会迁移文件的普通库。
        let library = match fs::read(data.join("library.json")) {
            Ok(raw) => serde_json::from_slice::<crate::Library>(&raw)
                .map_err(|error| format!("恢复后资源索引无法读取：{error}"))?,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => crate::Library::default(),
            Err(error) => return Err(format!("恢复后资源索引无法读取：{error}")),
        };
        crate::candidate_trash::recover_at(&data, &data.join("vault"), &library)
            .map_err(|error| format!("候选回收恢复需要核对：{error}"))?;
        let _migrated = migrate_vault();
        Ok(())
    });
    if !startup.ready {
        crate::write_log(
            "error",
            "startup.recovery",
            &startup.issues.join("；"),
            None,
        );
    }
    let tasks = if startup.ready {
        if let Err(error) = crate::apx_directories::repair_directories_after_software_update() {
            crate::write_log(
                "warn",
                "apx.directory_update",
                &error,
                None,
            );
        }
        crate::tasks::TaskManager::restore()
    } else {
        crate::tasks::TaskManager::default()
    };
    // 启动先保留已存记录，外部重命名和删除交给有文件标识的后台同步判定。

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(crate::startup_recovery::StartupRecoveryRuntime::new(
            startup,
        ))
        .manage(tasks)
        .manage(crate::directory_monitor::DirectoryMonitor::default())
        .manage(AppState {
            scan: Mutex::new(None),
            mutation: Arc::new(Mutex::new(())),
            scan_busy: Arc::new(AtomicBool::new(false)),
            preview_busy: Arc::new(AtomicBool::new(false)),
            preview_cancel: Arc::new(AtomicBool::new(false)),
            plugin_cancel: Arc::new(AtomicBool::new(false)),
            apx_cache_busy: Arc::new(Mutex::new(())),
            update_busy: Arc::new(AtomicBool::new(false)),
            update_cancel: Arc::new(AtomicBool::new(false)),
            import_queue: Arc::new(Mutex::new(None)),
        })
        .register_uri_scheme_protocol("vault", |ctx, request| {
            if !ctx
                .app_handle()
                .state::<crate::startup_recovery::StartupRecoveryRuntime>()
                .status()
                .ready
            {
                return not_found();
            }
            let uri = request.uri().to_string();
            let after = uri.split("://").nth(1).unwrap_or("");
            let encoded = match after.find(".localhost/") {
                Some(i) => &after[i + ".localhost/".len()..],
                None => after.strip_prefix("localhost/").unwrap_or(after),
            };
            // 修订参数只影响 WebView 请求缓存，不能成为文件路径的一部分。
            let path_str = percent_decode(encoded.split('?').next().unwrap_or(encoded));
            if !crate::originals::allowed_image(Path::new(&path_str)) {
                return not_found();
            }
            let ext = crate::originals::image_extension(Path::new(&path_str)).unwrap_or_default();
            let mime = mime_of(&ext);

            match fs::read(Path::new(&path_str)) {
                Ok(data) => tauri::http::Response::builder()
                    .status(200)
                    .header("Content-Type", mime)
                    .header("Cache-Control", "no-store")
                    .header("Access-Control-Allow-Origin", "*")
                    .body(data)
                    .unwrap_or_else(|_| not_found()),
                Err(_) => not_found(),
            }
        })
        .register_uri_scheme_protocol("apmm-preview", |ctx, request| {
            if !ctx
                .app_handle()
                .state::<crate::startup_recovery::StartupRecoveryRuntime>()
                .status()
                .ready
            {
                return not_found();
            }
            crate::ui_preview_plugin::serve(&request)
        })
        .register_asynchronous_uri_scheme_protocol("thumb", |ctx, request, responder| {
            if !ctx
                .app_handle()
                .state::<crate::startup_recovery::StartupRecoveryRuntime>()
                .status()
                .ready
            {
                responder.respond(not_found());
                return;
            }
            let uri = request.uri().to_string();
            let after = uri.split("://").nth(1).unwrap_or("");
            let encoded = after
                .split_once(".localhost/")
                .map(|(_, p)| p)
                .unwrap_or_else(|| after.strip_prefix("localhost/").unwrap_or(after));
            let decoded = percent_decode(encoded.split('?').next().unwrap_or(encoded));
            let path = std::path::PathBuf::from(decoded);
            tauri::async_runtime::spawn(async move {
                if !crate::originals::allowed_image(&path) {
                    responder.respond(not_found());
                    return;
                }
                let response = match crate::thumbnails::load(path).await {
                    Ok(bytes) => tauri::http::Response::builder()
                        .status(200)
                        .header("Content-Type", "image/png")
                        .header("Cache-Control", "no-store")
                        .header("Access-Control-Allow-Origin", "*")
                        .body(bytes)
                        .unwrap_or_else(|_| not_found()),
                    Err(_) => not_found(),
                };
                responder.respond(response);
            });
        })
        .invoke_handler(move |invoke| {
            let startup_allowed = invoke
                .message
                .webview_ref()
                .state::<crate::startup_recovery::StartupRecoveryRuntime>()
                .allowed(invoke.message.command());
            if !startup_allowed {
                invoke
                    .resolver
                    .reject("启动数据需要核对，普通操作已暂停；请使用启动恢复页面");
                return true;
            }
            if !crate::update_gate::allowed(invoke.message.command()) {
                invoke
                    .resolver
                    .reject("正在准备安装更新，新的写入操作暂时关闭");
                return true;
            }
            handler(invoke)
        })
        .setup(|app| {
            if app
                .state::<crate::startup_recovery::StartupRecoveryRuntime>()
                .status()
                .ready
            {
                crate::tasks::bridge(app.handle());
                crate::directory_monitor::start(app.handle());
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app, event| {
            if matches!(
                event,
                tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit
            ) {
                use tauri::Manager;
                app.state::<crate::directory_monitor::DirectoryMonitor>()
                    .stop();
            }
        });
}
