//! 提交按逐项事实落盘；库提交与结果落盘之间退出时只核对现有字节，不再次应用。
use super::commands;
use super::*;
use crate::*;
use serde_json::{json, Value};
use tauri::Manager;

fn location(item: &Item) -> (&str, &str, &str, &str) {
    let meta = &item.row["meta"];
    (
        meta["entityId"].as_str().unwrap_or_default(),
        meta["sectionKey"].as_str().unwrap_or_default(),
        meta["canonical"].as_str().unwrap_or_default(),
        item.row["hash"]
            .as_str()
            .or_else(|| meta["hash"].as_str())
            .unwrap_or_default(),
    )
}
pub(super) fn reconcile_with(
    session: &mut Session,
    lib: &Library,
    vault: &Path,
) -> Result<(), String> {
    for item in session.items.iter_mut().filter(|i| i.phase == "committing") {
        let (entity, section, canonical, hash) = location(item);
        let resource = lib_map(lib, &category_of(section))
            .get(entity)
            .and_then(|h| h.sections.get(section))
            .and_then(|s| s.resources.get(canonical));
        let entry = resource.and_then(|r| r.files.iter().find(|f| f.hash == hash));
        if let Some(file) = entry {
            let path = crate::packages::controlled_vault_file(vault, file)?;
            if sha256_file(&path)? != hash {
                return Err("已提交候选的字节发生变化，已保留会话供核对".into());
            }
            let wanted_apply = section != "temporary"
                && ((session.apply && item.row["path"].as_str().is_none())
                    || item.row["dropApplyExpected"] == true);
            let warning = if wanted_apply
                && item.row["status"] != "duplicate"
                && resource.is_some_and(|r| r.active_hash.as_deref() != Some(hash) || r.disabled)
            {
                Some("字节已入库，应用状态尚未确认，请在资源页核对")
            } else {
                None
            };
            item.result = Some(
                json!({"ok":true,"duplicate":item.row["status"]=="duplicate","file":item.row["meta"]["sourceName"],"recovered":true,"applyError":warning}),
            );
            item.phase = "completed".into();
        } else {
            item.phase = "interrupted".into();
        }
    }
    Ok(())
}
pub(super) fn reconcile(session: &mut Session) -> Result<(), String> {
    reconcile_with(session, &load_library(), &vault_dir())
}
fn record_error(item: &mut Item, error: &str) {
    item.phase = "failed".into();
    item.result = Some(json!({"ok":false,"file":item.row["meta"]["sourceName"],"reason":error}));
}
fn run_images(session: &mut Session, store: &Store, app: &tauri::AppHandle) -> Result<(), String> {
    for index in 0..session.items.len() {
        let item = &session.items[index];
        if !item.selected || item.phase == "completed" || item.row["path"].as_str().is_none() {
            continue;
        }
        crate::tasks::checkpoint(app)?;
        let state = app.state::<AppState>();
        let _mutation = state.mutation.lock().map_err(|_| "库写入锁已损坏")?;
        commands::verify_root(session)?;
        commands::validate_source(&item.row)?;
        let path = item.row["path"].as_str().unwrap().to_string();
        let hash = item.row["hash"].clone();
        let (entity, section, canonical, _) = location(item);
        // 旧草稿的临时归属只存在于分析元数据。玩家选中并确认后，沿用已审查的临时目标。
        let target = item
            .row
            .get("target")
            .filter(|v| v.is_object())
            .cloned()
            .unwrap_or_else(|| {
                if session.drop_mode && section == "temporary" {
                    json!({"temporary": true})
                } else {
                    Value::Null
                }
            });
        let lib = load_library();
        let first = session.drop_mode
            && section != "temporary"
            && lib_map(&lib, &category_of(section))
                .get(entity)
                .and_then(|h| h.sections.get(section))
                .and_then(|s| s.resources.get(canonical))
                .is_none_or(|r| r.files.is_empty());
        session.items[index].row["dropApplyExpected"] = json!(first);
        session.items[index].phase = "committing".into();
        store.save(session)?;
        crate::tasks::commit_phase(app)?;
        let result = crate::image_import::import_into(
            json!({"paths":[path.clone()],"expectedHashes":HashMap::from([(path.clone(),hash)]),"targets":HashMap::from([(path,target)]),"dropMode":session.drop_mode}),
            lib,
            &vault_dir(),
            save_library,
        );
        match result {
            Ok(mut results) => {
                let result = results.pop().ok_or("图片导入未返回逐项结果")?;
                session.items[index].phase = if result.ok { "completed" } else { "failed" }.into();
                session.items[index].result =
                    Some(serde_json::to_value(result).map_err(|e| e.to_string())?);
            }
            Err(error) => record_error(&mut session.items[index], &error),
        }
        store.save(session)?;
        crate::tasks::item_boundary(app);
    }
    Ok(())
}
fn run_packages(
    session: &mut Session,
    store: &Store,
    app: &tauri::AppHandle,
) -> Result<(), String> {
    let indices: Vec<usize> = session
        .items
        .iter()
        .enumerate()
        .filter(|(_, i)| i.selected && i.phase != "completed" && i.row["path"].as_str().is_none())
        .map(|(n, _)| n)
        .collect();
    if indices.is_empty() {
        return Ok(());
    }
    crate::tasks::checkpoint(app)?;
    commands::verify_root(session)?;
    let queue_id = session
        .queue_id
        .as_ref()
        .ok_or("加密包队列身份缺失")?
        .clone();
    let state = app.state::<AppState>();
    crate::packages::session_queue_sources(&queue_id, &store.directory(&session.id)?)?;
    crate::packages::restore_session_queue(
        &queue_id,
        &store.directory(&session.id)?,
        &state.import_queue,
    )?;
    let items=indices.iter().map(|i|json!({"id":session.items[*i].id,"applyMode":if session.apply{"applyAll"}else{"importOnly"}})).collect::<Vec<_>>();
    for i in &indices {
        session.items[*i].phase = "committing".into();
    }
    store.save(session)?;
    let args = serde_json::from_value(
        json!({"queueId":queue_id,"items":items,"useApplicationState":session.apply}),
    )
    .map_err(|e| e.to_string())?;
    let result = crate::packages::package_import_session_commit_blocking(
        args,
        app.clone(),
        state.import_queue.clone(),
        state.mutation.clone(),
        (session.game_root.clone(), session.game_identity.clone()),
    );
    reconcile(session)?;
    for i in indices {
        if session.items[i].phase != "completed" {
            record_error(
                &mut session.items[i],
                result
                    .as_ref()
                    .err()
                    .map(String::as_str)
                    .unwrap_or("提交后未能核对候选，请在资源页检查"),
            );
        }
    }
    store.save(session)?;
    crate::tasks::item_boundary(app);
    Ok(())
}
pub(crate) fn execute(id: String, revision: u64, app: tauri::AppHandle) -> Result<Value, String> {
    let store = Store::current();
    let _operation = store.guard()?;
    let mut session = store.load(&id)?;
    let _catalog = session
        .catalog_revision
        .as_deref()
        .map(crate::resource_index::pin_revision)
        .transpose()?;
    commands::verify_root(&session)?;
    if session.items.iter().any(|item| {
        item.selected && item.phase != "completed" && item.row["path"].as_str().is_none()
    }) {
        let queue_id = session.queue_id.as_deref().ok_or("加密包队列身份缺失")?;
        let state = app.state::<AppState>();
        crate::packages::session_queue_sources(queue_id, &store.directory(&session.id)?)?;
        crate::packages::restore_session_queue(
            queue_id,
            &store.directory(&session.id)?,
            &state.import_queue,
        )?;
    }
    if commands::refresh(&mut session)? {
        session.revision = session.revision.checked_add(1).ok_or("会话版本已达上限")?;
        store.save(&session)?;
        return Err("来源或资源库状态已变化，请重新打开会话审查".into());
    }
    session.begin_commit(revision)?;
    store.save(&session)?;
    let result = run_images(&mut session, &store, &app)
        .and_then(|_| run_packages(&mut session, &store, &app));
    session.accepted_revision = None;
    session.state = if session
        .items
        .iter()
        .all(|i| !i.selected || i.phase == "completed")
    {
        "completed"
    } else {
        "interrupted"
    }
    .into();
    store.save(&session)?;
    result?;
    serde_json::to_value(session).map_err(|e| e.to_string())
}
