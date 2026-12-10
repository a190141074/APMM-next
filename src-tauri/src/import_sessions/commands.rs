//! 会话命令只接收来源与审查决定，分析、版本和提交事实由后端产生。
//! Modified by OpenAI - 2026-12-10。阻塞操作继承任务固定的公共资料修订。
use super::*;
use crate::*;
use serde_json::{json, Value};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct CreateArgs {
    pub queue_id: Option<String>,
    #[serde(default)]
    pub paths: Vec<String>,
    pub target: Option<Value>,
    #[serde(default)]
    pub drop_mode: bool,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct ReviewArgs {
    pub id: String,
    pub revision: u64,
    pub decisions: Vec<Decision>,
    pub apply: bool,
    pub accept: bool,
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct UnlockArgs {
    pub id: String,
    pub revision: u64,
    pub passwords: HashMap<String, String>,
}
#[derive(Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub(crate) struct ImportSessionSummary {
    pub id: String,
    pub state: String,
    #[ts(type = "number")]
    pub created_at: u64,
    pub total: usize,
    pub completed: usize,
}
#[derive(Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub(crate) struct ImportSessionListing {
    pub sessions: Vec<ImportSessionSummary>,
    pub errors: Vec<String>,
}
pub(super) fn root_binding() -> Result<(String, String), String> {
    let path = load_library().settings.modimg_path;
    let identity = if path.is_empty() || !Path::new(&path).exists() {
        String::new()
    } else {
        crate::resource_journal::root_identity(Path::new(&path))?
    };
    Ok((path, identity))
}
pub(super) fn verify_root(session: &Session) -> Result<(), String> {
    if root_binding()? != (session.game_root.clone(), session.game_identity.clone()) {
        return Err("游戏目录或目录身份已变化，请重新创建导入会话".into());
    }
    Ok(())
}
fn strip_preview(row: &mut Value) {
    if let Some(object) = row.as_object_mut() {
        object.remove("previewUrl");
    }
    if let Some(meta) = row.get_mut("meta").and_then(Value::as_object_mut) {
        meta.remove("previewUrl");
    }
}
pub(super) fn validate_source(row: &Value) -> Result<(), String> {
    let Some(path) = row["path"].as_str() else {
        return Ok(());
    };
    let path = Path::new(path);
    regular(path)?;
    let identity = crate::directory_files::file_identity(path).ok_or("无法核对来源文件身份")?;
    if row["sourceIdentity"].as_str() != Some(&identity)
        || row["hash"].as_str() != Some(sha256_file(path)?.as_str())
        || crate::directory_files::file_identity(path).as_deref() != Some(&identity)
    {
        return Err("来源文件已变化，请重新分析后确认".into());
    }
    Ok(())
}
/// 只重算派生状态。来源改变会使旧人工接受失效，完成项保持原事实。
pub(super) fn refresh(session: &mut Session) -> Result<bool, String> {
    let _catalog = session
        .catalog_revision
        .as_deref()
        .map(crate::resource_index::pin_revision)
        .transpose()?;
    let lib = load_library();
    let mut changed = false;
    for item in session
        .items
        .iter_mut()
        .filter(|item| item.phase != "completed")
    {
        let mut next = item.row.clone();
        if let Some(path) = item.row["path"].as_str() {
            let target = item.row.get("target").filter(|v| v.is_object()).cloned();
            let mut rows = crate::image_import::images_inspect(vec![path.into()], target)?;
            next = rows.remove(0);
            next["id"] = json!(item.id);
            strip_preview(&mut next);
            next["sourceIdentity"] =
                json!(crate::directory_files::file_identity(Path::new(path)).unwrap_or_default());
            if let Some(target) = item.row.get("target") {
                next["target"] = target.clone();
            }
        }
        if next["status"] != "error" {
            let meta = &next["meta"];
            let section = meta["sectionKey"].as_str().unwrap_or_default();
            let resource = lib_map(&lib, &category_of(section))
                .get(meta["entityId"].as_str().unwrap_or_default())
                .and_then(|h| h.sections.get(section))
                .and_then(|s| {
                    s.resources
                        .get(meta["canonical"].as_str().unwrap_or_default())
                });
            let hash = next["hash"]
                .as_str()
                .or_else(|| meta["hash"].as_str())
                .unwrap_or_default();
            let duplicate = resource.is_some_and(|r| r.files.iter().any(|f| f.hash == hash));
            let conflict =
                !duplicate && resource.is_some_and(|r| r.active_hash.is_some() && !r.disabled);
            next["status"] = json!(if duplicate {
                "duplicate"
            } else if conflict {
                "conflict"
            } else {
                "new"
            });
            next["conflict"] = json!(conflict);
        }
        if next != item.row {
            changed = true;
            item.row = next;
        }
    }
    if changed {
        session.accepted_revision = None;
    }
    Ok(changed)
}
pub(super) fn create(
    args: CreateArgs,
    queue: Arc<Mutex<Option<PackageImportQueue>>>,
    store: &Store,
) -> Result<Session, String> {
    let _lock = store.guard()?;
    if args.paths.len() > 10000 {
        return Err("单会话最多处理 10000 张图片".into());
    }
    let mut rows = Vec::new();
    if let Some(id) = &args.queue_id {
        let preview = package_import_queue_preview_blocking(
            serde_json::from_value(json!({"queueId":id})).map_err(|e| e.to_string())?,
            queue.clone(),
        )?;
        rows.extend(
            serde_json::to_value(preview).map_err(|e| e.to_string())?["files"]
                .as_array()
                .ok_or("包分析结果无效")?
                .clone(),
        );
    }
    rows.extend(crate::image_import::images_inspect(
        args.paths,
        args.target.clone(),
    )?);
    if rows.is_empty() || rows.len() > 10000 {
        return Err("导入会话数量无效".into());
    }
    let id = crate::packages::new_queue_id();
    let directory = store.directory(&id)?;
    if directory.exists() {
        return Err("会话目录已存在".into());
    }
    ensure_dir(&directory).map_err(|e| e.to_string())?;
    if let Some(queue_id) = &args.queue_id {
        crate::packages::save_session_queue(queue_id, &directory, &queue)?;
    }
    let (game_root, game_identity) = root_binding()?;
    let mut identities = HashSet::new();
    let items = rows
        .into_iter()
        .map(|mut row| {
            strip_preview(&mut row);
            if let Some(path) = row["path"].as_str() {
                let identity =
                    crate::directory_files::file_identity(Path::new(path)).unwrap_or_default();
                row["sourceIdentity"] = json!(identity);
                if let Some(target) = &args.target {
                    row["target"] = target.clone();
                }
            }
            let id = row["id"].as_str().ok_or("条目身份缺失")?.to_string();
            if !identities.insert(id.clone()) {
                return Err("导入来源包含重复条目".to_string());
            }
            let selected = row["status"] != "duplicate"
                && row["status"] != "error"
                && row["meta"]["sectionKey"] != "temporary";
            Ok(Item {
                id,
                row,
                selected,
                phase: "review".into(),
                result: None,
            })
        })
        .collect::<Result<Vec<_>, String>>()?;
    let mut session = Session {
        schema: 1,
        catalog_revision: Some(crate::resource_index::current().revision.clone()),
        id,
        queue_id: args.queue_id,
        revision: 1,
        accepted_revision: None,
        state: "review".into(),
        created_at: unix_now(),
        game_root,
        game_identity,
        items,
        apply: false,
        drop_mode: args.drop_mode,
    };
    refresh(&mut session)?;
    store.save(&session)?;
    Ok(session)
}
#[tauri::command]
pub async fn import_session_create(
    args: CreateArgs,
    state: tauri::State<'_, AppState>,
) -> Result<Session, String> {
    let queue = state.import_queue.clone();
    crate::resource_index::spawn_blocking(move || create(args, queue, &Store::current()))
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn import_sessions_list() -> Result<ImportSessionListing, String> {
    crate::resource_index::spawn_blocking(|| {
        Store::current()
            .list()
            .map(|(rows, errors)| ImportSessionListing {
                sessions: rows
                    .into_iter()
                    .map(|s| ImportSessionSummary {
                        id: s.id,
                        state: s.state,
                        created_at: s.created_at,
                        total: s.items.len(),
                        completed: s.items.iter().filter(|i| i.phase == "completed").count(),
                    })
                    .collect(),
                errors,
            })
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn import_session_resume(
    id: String,
    state: tauri::State<'_, AppState>,
) -> Result<ImportSessionResume, String> {
    let queue = state.import_queue.clone();
    crate::resource_index::spawn_blocking(move || {
        let store = Store::current();
        let _lock = store.guard()?;
        let mut session = store.load(&id)?;
        let _catalog = session
            .catalog_revision
            .as_deref()
            .map(crate::resource_index::pin_revision)
            .transpose()?;
        if matches!(session.state.as_str(), "completed" | "cancelled") {
            return Err("会话已经结束".into());
        }
        verify_root(&session)?;
        if session.state == "committing" {
            super::execute::reconcile(&mut session)?;
            session.state = "interrupted".into();
        }
        refresh(&mut session)?;
        session.accepted_revision = None;
        session.revision = session.revision.checked_add(1).ok_or("会话版本已达上限")?;
        store.save(&session)?;
        let mut sources = Vec::new();
        let mut password_required = false;
        if session
            .items
            .iter()
            .any(|item| item.phase != "completed" && item.row["path"].as_str().is_none())
        {
            let id = session.queue_id.as_deref().ok_or("加密包队列身份缺失")?;
            let directory = store.directory(&session.id)?;
            sources = crate::packages::session_queue_sources(id, &directory)?;
            password_required =
                !crate::packages::session_queue_authenticated(id, &directory, &queue)?;
            if !password_required {
                crate::packages::restore_session_queue(id, &directory, &queue)?;
            }
        }
        Ok(ImportSessionResume {
            session,
            package_sources: sources,
            password_required,
        })
    })
    .await
    .map_err(|e| e.to_string())?
}
/// 密码经独立即时命令验证，不进入任务参数或持久记录；版本检查防止旧窗口解锁新分析。
#[tauri::command]
pub async fn import_session_unlock(
    args: UnlockArgs,
    state: tauri::State<'_, AppState>,
) -> Result<Session, String> {
    let queue = state.import_queue.clone();
    crate::resource_index::spawn_blocking(move || {
        let store = Store::current();
        let _lock = store.guard()?;
        let mut session = store.load(&args.id)?;
        verify_root(&session)?;
        if session.revision != args.revision
            || !matches!(session.state.as_str(), "review" | "interrupted")
        {
            return Err("解锁请求已过期，请重新打开当前会话".into());
        }
        let next = session.revision.checked_add(1).ok_or("会话版本已达上限")?;
        let id = session.queue_id.as_deref().ok_or("会话没有待校验的原包")?;
        crate::packages::unlock_session_queue(
            id,
            &store.directory(&session.id)?,
            &queue,
            &args.passwords,
        )?;
        refresh(&mut session)?;
        session.revision = next;
        session.accepted_revision = None;
        store.save(&session)?;
        Ok(session)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn import_session_review(args: ReviewArgs) -> Result<Session, String> {
    crate::resource_index::spawn_blocking(move || {
        let store = Store::current();
        let _lock = store.guard()?;
        let mut session = store.load(&args.id)?;
        verify_root(&session)?;
        session.review(args.revision, args.decisions, args.apply, args.accept)?;
        refresh(&mut session)?;
        store.save(&session)?;
        Ok(session)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub async fn import_session_discard(id: String) -> Result<(), String> {
    crate::resource_index::spawn_blocking(move || {
        let store = Store::current();
        let _lock = store.guard()?;
        let mut session = store.load(&id)?;
        session.state = "cancelled".into();
        session.accepted_revision = None;
        store.save(&session)
    })
    .await
    .map_err(|e| e.to_string())?
}
