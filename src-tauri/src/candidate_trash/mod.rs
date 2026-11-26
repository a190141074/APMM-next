//! 候选回收保存完整资料与已校验载荷，恢复和收尾重试分别受明确操作与身份凭据约束。
use crate::management_types::ResourceSlot;
use crate::*;
use ts_rs::TS;
mod operations;
mod recovery;
mod store;
pub(crate) use operations::{remove_at, restore_at};
pub(crate) use recovery::{recover_at, retry_cleanup_at};
use store::*;

#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub(crate) struct TrashRecord {
    pub id: String,
    pub source_name: String,
    pub slot: ResourceSlot,
    pub original_path: String,
    pub status: String,
    #[ts(type = "number")]
    pub bytes: u64,
    #[ts(type = "number")]
    pub removed_at: u64,
    pub was_active: bool,
    pub shared_references: usize,
    pub error: Option<String>,
    pub can_restore: bool,
    pub can_retry_cleanup: bool,
}
pub(super) fn summary(intent: &Intent, state: &Progress) -> TrashRecord {
    TrashRecord {
        id: intent.id.clone(),
        source_name: intent.candidate.source_name.clone(),
        slot: intent.slot.clone(),
        original_path: intent
            .vault
            .join(&intent.relative)
            .to_string_lossy()
            .into_owned(),
        status: state.status.clone(),
        bytes: intent.bytes,
        removed_at: intent.created_at,
        was_active: intent.was_active,
        shared_references: intent.references.len(),
        error: state.error.clone(),
        can_restore: matches!(state.status.as_str(), "ready" | "cleanup-pending"),
        can_retry_cleanup: matches!(
            state.status.as_str(),
            "cleanup-pending" | "restored-pending-cleanup"
        ) && unix_now() <= intent.retry_until,
    }
}
pub(super) fn resource<'a>(lib: &'a Library, slot: &ResourceSlot) -> Option<&'a ResourceEntry> {
    lib_map(lib, &slot.category)
        .get(&slot.hero_id)?
        .sections
        .get(&slot.section_key)?
        .resources
        .get(&slot.canonical)
}
pub(super) fn restored_candidate(lib: &Library, intent: &Intent, target: &Evidence) -> bool {
    let mut expected = intent.candidate.clone();
    expected.fs_identity = target.identity.clone();
    resource(lib, &intent.slot).is_some_and(|r| {
        r.files.iter().any(|file| {
            serde_json::to_value(file).ok() == serde_json::to_value(&expected).ok()
                && target.hash == intent.source.hash
                && vault_path(&intent.vault, file) == intent.vault.join(&intent.relative)
        })
    })
}

/// 兼容既有删除入口，调用方的确认继续覆盖此操作；只把最后引用的源文件隔离。
pub(crate) async fn remove(
    args: ActiveArgs,
    mutation: std::sync::Arc<std::sync::Mutex<()>>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = mutation.lock().map_err(|_| "库写入锁已损坏")?;
        let mut lib = load_library();
        let hash = args.hash.as_deref().ok_or("请选择候选")?;
        let slot = ResourceSlot {
            category: category_of(&args.section_key),
            hero_id: args.hero_id,
            section_key: args.section_key,
            canonical: args.canonical,
        };
        let game = lib.settings.modimg_path.clone();
        remove_at(
            &data_dir(),
            &vault_dir(),
            &mut lib,
            &slot,
            hash,
            |updated, was_active| {
                if was_active && !game.trim().is_empty() {
                    crate::resource_transaction::apply_batch(
                        Path::new(&game),
                        &[(slot.canonical.clone(), None)],
                        || save_library(updated),
                    )
                } else {
                    save_library(updated)
                }
            },
        )
        .map(|_| ())
    })
    .await
    .map_err(|error| format!("移除候选失败：{error}"))?
}
/// 查询仅返回当前记录与错误，不隐式执行恢复或清理。
#[tauri::command]
pub(crate) async fn candidate_trash_list() -> Result<Vec<TrashRecord>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let data = data_dir();
        let vault = data.join("vault");
        list_at(&data, &vault)
    })
    .await
    .map_err(|e| e.to_string())?
}
pub(crate) fn list_at(data: &Path, vault: &Path) -> Result<Vec<TrashRecord>, String> {
    let mut records = vec![];
    for id in ids(data)? {
        match load(data, vault, &id) {
            Ok((intent, state)) => {
                let mut row = summary(&intent, &state);
                if let Err(e) = require(&payload(data, &id)?, &intent.payload) {
                    row.error = Some(e);
                    row.can_restore = false;
                    row.can_retry_cleanup = false;
                }
                records.push(row);
            }
            Err(e) => records.push(TrashRecord {
                id: id.clone(),
                source_name: format!("不可用记录 {id}"),
                slot: ResourceSlot::default(),
                original_path: directory(data, &id)?.display().to_string(),
                status: "error".into(),
                bytes: 0,
                removed_at: 0,
                was_active: false,
                shared_references: 0,
                error: Some(e),
                can_restore: false,
                can_retry_cleanup: false,
            }),
        }
    }
    records.sort_by(|a, b| b.removed_at.cmp(&a.removed_at));
    Ok(records)
}
/// 只有维护界面明确确认后才恢复候选；既有游戏应用状态不在此入口改变。
#[tauri::command(rename_all = "camelCase")]
pub(crate) async fn candidate_trash_restore(
    id: String,
    state: tauri::State<'_, AppState>,
) -> Result<(), String> {
    let mutation = state.mutation.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = mutation.lock().map_err(|_| "库写入锁已损坏")?;
        let mut lib = load_library();
        restore_at(&data_dir(), &vault_dir(), &mut lib, &id, save_library)
    })
    .await
    .map_err(|error| format!("恢复候选失败：{error}"))?
}
/// 收尾只删除凭据记录的隔离副本，不接受任意路径，也不终止占用文件的进程。
#[tauri::command(rename_all = "camelCase")]
pub(crate) async fn candidate_trash_retry_cleanup(
    id: String,
    state: tauri::State<'_, AppState>,
) -> Result<(), String> {
    let mutation = state.mutation.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = mutation.lock().map_err(|_| "库写入锁已损坏")?;
        let lib = load_library();
        retry_cleanup_at(&data_dir(), &vault_dir(), &lib, &id)
    })
    .await
    .map_err(|error| format!("重试回收收尾失败：{error}"))?
}
#[cfg(test)]
#[path = "../../../test/rust/candidate_trash/tests.rs"]
mod tests;
