//! 把现有命令放入统一任务中心；后台生命周期独立于页面。
//! 修改日期：2026-12-08。安装先发布成功终态并释放通道，再安排独立的 APX 后台缓存。
//! Modified by OpenAI - 2026-12-09。只读查重独立排队，候选回收继续使用写入通道。
//! Modified by OpenAI - 2026-12-10。任务固定公共资料修订，更新通过同一写入通道提交。
use crate::*;
use serde_json::{json, Value};
use tauri::Manager;
#[tauri::command]
pub fn task_execute(
    kind: String,
    title: String,
    args: Value,
    app: tauri::AppHandle,
) -> Result<String, String> {
    if !matches!(
        kind.as_str(),
        "scan"
            | "candidate-similarity-scan"
            | "candidate-similarity-clean"
            | "preset-create"
            | "images-import"
            | "preview"
            | "apx-install"
            | "apx-restore"
            | "apx-cache"
            | "apx-prefetch"
            | "apx-export"
            | "workshop-install"
            | "author-upload"
            | "workshop-uninstall"
            | "package-export"
            | "quick-export"
            | "package-commit"
            | "import-session"
            | "migration"
            | "update-download"
            | "aux-install"
            | "aux-run"
            | "aux-export"
            | "ui-preview-install"
            | "mod-preview"
            | "mod-preview-export"
            | "resource-index-update"
    ) {
        return Err("未知任务类型".into());
    }
    let mut args = if kind == "author-upload" {
        let id = args["id"].as_str().ok_or("缺少投稿快照编号")?;
        uuid::Uuid::parse_str(id).map_err(|_| "投稿快照编号无效")?;
        json!({"id":id})
    } else {
        args
    };
    let catalog_snapshot = match args["catalogRevision"].as_str() {
        Some(revision) => crate::resource_index::snapshot_at(revision)?,
        None => crate::resource_index::current(),
    };
    if let Some(object) = args.as_object_mut() {
        object.insert("catalogRevision".into(), json!(catalog_snapshot.revision));
    }
    let manager = app.state::<crate::tasks::TaskManager>();
    let (id, cancel, created) = manager.begin(&title, &kind, args.clone());
    if !created {
        return Ok(id);
    }
    // 版本属于任务上下文，保留在重试记录中，不混入专业模块的严格请求格式。
    if let Some(object) = args.as_object_mut() {
        object.remove("catalogRevision");
    }
    let returned = id.clone();
    if kind == "candidate-similarity-scan" {
        let lane = manager.scan_lane.clone();
        tauri::async_runtime::spawn(crate::resource_index::scope(catalog_snapshot, async move {
            let Ok(_permit) = lane.acquire_owned().await else {
                return;
            };
            if cancel.load(Ordering::Acquire) {
                app.state::<crate::tasks::TaskManager>().finish(
                    &app,
                    &id,
                    Err("排队扫描已取消".into()),
                );
                return;
            }
            app.state::<crate::tasks::TaskManager>().start(&app, &id);
            let handle = app.clone();
            let task_id = id.clone();
            let result = crate::resource_index::spawn_blocking(move || {
                let category = args["category"].as_str().map(String::from);
                crate::candidate_similarity::scan_task(&handle, &task_id, category, &cancel)
            })
            .await
            .map_err(|error| format!("相似扫描失败：{error}"))
            .and_then(|value| value);
            app.state::<crate::tasks::TaskManager>()
                .finish(&app, &id, result);
        }));
        return Ok(returned);
    }
    let lane = manager.lane.clone();
    if kind == "apx-prefetch" {
        let platform = resolve_plugin_platform(args["platform"].as_str());
        tauri::async_runtime::spawn(crate::apx::cache_jobs::run(app, id, platform, cancel, lane));
        return Ok(returned);
    }
    tauri::async_runtime::spawn(crate::resource_index::scope(catalog_snapshot, async move {
        let _permit = lane.acquire_owned().await.unwrap();
        if cancel.load(Ordering::Acquire) {
            app.state::<crate::tasks::TaskManager>().finish(
                &app,
                &id,
                Err("排队任务已取消".into()),
            );
            return;
        }
        app.state::<crate::tasks::TaskManager>().start(&app, &id);
        let value = |key: &str| args[key].as_str().unwrap_or_default().to_string();
        let platform = args["platform"].as_str().map(String::from);
        let result: Result<Value, String> = async {
            match kind.as_str() {
                "resource-index-update" => {
                    crate::resource_index::commands::update_task(
                        &app,
                        &id,
                        args.clone(),
                        cancel.clone(),
                    )
                    .await
                }
                "candidate-similarity-clean" => {
                    let handle = app.clone();
                    let task_id = id.clone();
                    let input = args.clone();
                    let flag = cancel.clone();
                    crate::resource_index::spawn_blocking(move || {
                        crate::candidate_similarity::clean_task(&handle, &task_id, input, &flag)
                    })
                    .await
                    .map_err(|error| format!("候选回收失败：{error}"))?
                }
                "preset-create" => {
                    let handle = app.clone();
                    let task = id.clone();
                    let name = value("name");
                    let scope = value("scope");
                    let selected: Vec<crate::management_types::ResourceSlot> =
                        serde_json::from_value(args["selected"].clone())
                            .map_err(|_| "预设槽位参数无效")?;
                    crate::resource_index::spawn_blocking(move || {
                        crate::presets::create_task(name, scope, selected, &handle, &task)
                            .map(|preset| json!(preset))
                    })
                    .await
                    .map_err(|error| format!("创建预设任务失败：{error}"))?
                }
                "author-upload" => crate::author::upload(value("id"), app.clone()).await,
                "scan" => {
                    let handle = app.clone();
                    crate::resource_index::spawn_blocking(move || {
                        let result = crate::directory_scan::full_scan(&handle);
                        crate::directory_monitor::finished(&handle, result.as_ref().err().cloned());
                        result.map(|v| json!(v))
                    })
                    .await
                    .map_err(|e| e.to_string())?
                }
                "images-import" => {
                    let handle = app.clone();
                    let input = args.clone();
                    let task_id = id.clone();
                    crate::resource_index::spawn_blocking(move || {
                        let paths: Vec<String> = serde_json::from_value(input["paths"].clone())
                            .map_err(|e| e.to_string())?;
                        if let Some(expected) = input["expectedHashes"].as_object() {
                            for path in &paths {
                                crate::tasks::checkpoint(&handle)?;
                                if expected.get(path).and_then(Value::as_str)
                                    != Some(sha256_file(Path::new(path))?.as_str())
                                {
                                    return Err("图片在预览后发生变化，请重新识别".into());
                                }
                            }
                        }
                        crate::tasks::commit_phase(&handle)?;
                        let (output, revision) = crate::image_import::import_task(input, &handle)?;
                        if let Some(revision) = revision {
                            handle
                                .state::<crate::tasks::TaskManager>()
                                .record_workspace_revision(&task_id, revision);
                        }
                        // 图片导入允许逐项失败，保留每项结果供结果页准确统计和定位。
                        Ok::<Value, String>(json!(output))
                    })
                    .await
                    .map_err(|e| e.to_string())?
                }
                "import-session" => {
                    let handle = app.clone();
                    let session_id = value("id");
                    let revision = args["revision"].as_u64().ok_or("缺少导入审查版本")?;
                    crate::resource_index::spawn_blocking(move || {
                        crate::import_sessions::execute(session_id, revision, handle)
                    })
                    .await
                    .map_err(|e| e.to_string())?
                }
                "preview" => preview_download(Some(false), app.clone(), app.state())
                    .await
                    .map(|v| json!(v)),
                "apx-install" => plugin_install(
                    platform,
                    Some(args["force"].as_bool().unwrap_or(false)),
                    app.clone(),
                    app.state(),
                )
                .await
                .map(|v| json!(v)),
                "apx-restore" => plugin_restore(platform, app.clone(), app.state())
                    .await
                    .map(|v| json!(v)),
                "apx-cache" | "apx-prefetch" => {
                    plugin_prepare_cache(platform, app.clone(), app.state())
                        .await
                        .map(|v| json!(v))
                }
                "apx-export" => plugin_export(
                    platform,
                    value("destination"),
                    Some(args["useCached"].as_bool().unwrap_or(false)),
                    app.clone(),
                    app.state(),
                )
                .await
                .map(|v| json!(v)),
                "workshop-install" => workshop_install(
                    serde_json::from_value::<crate::workshop::InstallRequest>({
                        let mut request = args.clone();
                        request["catalogRevision"] =
                            json!(crate::resource_index::current().revision);
                        request
                    })
                    .map_err(|_| "安装请求无效，请重新预检")?,
                    app.clone(),
                    app.state(),
                )
                .await
                .map(|v| json!(v)),
                "workshop-uninstall" => workshop_uninstall(value("id"), app.state())
                    .await
                    .map(|v| json!(v)),
                "package-export" => package_export(
                    serde_json::from_value(args.clone()).map_err(|e| e.to_string())?,
                    app.clone(),
                    app.state(),
                )
                .await
                .map(|v| json!(v)),
                "quick-export" => quick_export(
                    serde_json::from_value(args.clone()).map_err(|e| e.to_string())?,
                    app.clone(),
                    app.state(),
                )
                .await
                .map(|v| json!(v)),
                "package-commit" => package_import_queue_commit(
                    serde_json::from_value({
                        let mut request = args.clone();
                        request["catalogRevision"] =
                            json!(crate::resource_index::current().revision);
                        request
                    })
                    .map_err(|e| e.to_string())?,
                    app.clone(),
                    app.state(),
                )
                .await
                .map(|v| json!(v)),
                "update-download" => {
                    update_download(value("version"), platform, app.clone(), app.state())
                        .await
                        .map(|v| json!(v))
                }
                "migration" => {
                    let handle = app.clone();
                    let task = id.clone();
                    let flag = cancel.clone();
                    let source = PathBuf::from(value("source"));
                    crate::resource_index::spawn_blocking(move || {
                        crate::migration::copy_library(&source, &handle, &task, &flag)
                    })
                    .await
                    .map_err(|e| e.to_string())?
                }
                "aux-install" => crate::auxiliary::install(&app, &id, args.clone(), &cancel).await,
                "aux-run" => {
                    let report = crate::auxiliary::run(&app, &id, args.clone(), &cancel).await?;
                    crate::tasks::complete_asset_run(report, || crate::tasks::commit_phase(&app))
                }
                "aux-export" => {
                    crate::asset_workbench::export(&app, &id, args.clone(), &cancel).await
                }
                "ui-preview-install" => {
                    crate::ui_preview_plugin::install(&app, &id, args.clone(), &cancel).await
                }
                "mod-preview" => crate::mod_preview::prepare(&app, args.clone(), &cancel).await,
                "mod-preview-export" => {
                    crate::mod_preview::export_snapshots(&app, args.clone(), &cancel).await
                }
                _ => Err("未识别任务".into()),
            }
        }
        .await;
        // 提取工具可能更新 assets/maps，即使部分失败也要重新读取已落盘的名称。
        if kind == "aux-run" || kind == "migration" {
            crate::resource_rules::reload_catalog_names();
        }
        let installed_platform = if kind == "apx-install" {
            result
                .as_ref()
                .ok()
                .and_then(|value| value["platform"].as_str())
                .map(String::from)
        } else {
            None
        };
        app.state::<crate::tasks::TaskManager>()
            .finish(&app, &id, result);
        drop(_permit);
        if let Some(platform) = installed_platform {
            crate::apx::cache_jobs::schedule(&app, &platform);
        }
    }));
    Ok(returned)
}
