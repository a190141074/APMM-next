//! 清理逐项复用回收事务；每项提交前复核现存摘要、保护状态和同组保留项。
//! Modified by OpenAI - 2026-12-09
use super::*;
use serde_json::{json, Value};
use std::collections::HashSet;
use store::{ScanRecord, Scanned};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct CleanArgs {
    pub scan_id: String,
    pub threshold: f64,
    pub candidate_ids: Vec<String>,
}

fn actual_game_hashes(lib: &Library, item: &Scanned) -> Result<HashSet<String>, String> {
    let game = Path::new(&lib.settings.modimg_path);
    if lib.settings.modimg_path.trim().is_empty() || !game.is_dir() {
        return Ok(HashSet::new());
    }
    canonical_modimg_files(game, &item.slot.canonical)?
        .iter()
        .map(|path| sha256_file(path))
        .collect()
}

fn survivor_present(record: &ScanRecord, lib: &Library, saved: &Scanned) -> bool {
    saved.slot.entry(lib).is_some_and(|entry| {
        entry.files.iter().any(|file| {
            file.hash == saved.candidate.hash
                && store::candidate_path(&record.vault, file).ok().as_deref()
                    == Some(Path::new(&saved.candidate.path))
        })
    }) && crate::file_verification::Stamp::read(Path::new(&saved.candidate.path))
        .ok()
        .as_ref()
        == Some(&saved.stamp)
        && sha256_file(Path::new(&saved.candidate.path))
            .ok()
            .as_deref()
            == Some(saved.candidate.hash.as_str())
}

fn validate_item<'a>(
    record: &'a ScanRecord,
    lib: &Library,
    threshold: f64,
    id: &str,
) -> Result<&'a Scanned, String> {
    let item = record
        .items
        .iter()
        .find(|item| item.candidate.id == id)
        .ok_or("所选候选不属于当前扫描")?;
    let protected = groups::protection(lib, &record.vault, item);
    if !protected.is_empty() {
        return Err(protected.join("、"));
    }
    let current = groups::slot_groups(record, lib, threshold, &item.slot)?;
    let group = current
        .iter()
        .find(|group| group.candidates.iter().any(|candidate| candidate.id == id))
        .ok_or("相似组已变化或只剩一份候选，请重新扫描")?;
    let retained = group
        .candidates
        .iter()
        .filter(|candidate| candidate.id != id)
        .any(|candidate| {
            record
                .items
                .iter()
                .find(|saved| saved.candidate.id == candidate.id)
                .is_some_and(|saved| survivor_present(record, lib, saved))
        });
    if !retained {
        return Err("每组至少保留一份内容未变化的候选".into());
    }
    if actual_game_hashes(lib, item)?.contains(&item.candidate.hash) {
        return Err("当前游戏槽位内容正在使用此候选".into());
    }
    if sha256_file(Path::new(&item.candidate.path))? != item.candidate.hash {
        return Err("候选内容在扫描后发生变化，请重新扫描".into());
    }
    Ok(item)
}

pub(super) fn validate_selection(
    record: &ScanRecord,
    lib: &Library,
    args: &CleanArgs,
) -> Result<(), String> {
    groups::threshold(args.threshold)?;
    if args.candidate_ids.is_empty() || args.candidate_ids.len() > 1000 {
        return Err("请选择 1 到 1000 项候选".into());
    }
    let selected: HashSet<_> = args.candidate_ids.iter().collect();
    if selected.len() != args.candidate_ids.len() {
        return Err("候选选择重复，请重新审查".into());
    }
    let current = groups::groups(record, lib, args.threshold)?;
    for id in &args.candidate_ids {
        if !current
            .iter()
            .any(|group| group.candidates.iter().any(|candidate| &candidate.id == id))
        {
            return Err("所选候选不属于当前相似组，请重新审查".into());
        }
    }
    for group in &current {
        let chosen = group
            .candidates
            .iter()
            .filter(|candidate| selected.contains(&candidate.id))
            .count();
        if chosen > 0 && chosen == group.candidates.len() {
            return Err("每组至少保留一份候选".into());
        }
    }
    Ok(())
}

/// 单项删除不能改变应用中的游戏文件；真正的载荷备份与恢复凭据仍由回收模块负责。
pub(super) fn remove_one_at(
    record: &ScanRecord,
    lib: &mut Library,
    threshold: f64,
    id: &str,
    commit: impl FnOnce(&Library) -> Result<(), String>,
) -> Result<crate::candidate_trash::TrashRecord, String> {
    let item = validate_item(record, lib, threshold, id)?;
    let current = groups::slot_groups(record, lib, threshold, &item.slot)?;
    let group = current
        .iter()
        .find(|group| group.candidates.iter().any(|candidate| candidate.id == id))
        .ok_or("相似组已变化")?;
    let survivors = record
        .items
        .iter()
        .filter(|saved| {
            saved.candidate.id != id
                && group
                    .candidates
                    .iter()
                    .any(|candidate| candidate.id == saved.candidate.id)
        })
        .collect::<Vec<_>>();
    crate::candidate_trash::remove_at(
        &record.data,
        &record.vault,
        lib,
        &item.slot,
        &item.candidate.hash,
        |updated, was_active| {
            if was_active {
                return Err("当前应用候选不能通过相似查重清理".into());
            }
            // 复制回收载荷可能较慢，真正发布库之前再次确认保留项和游戏应用状态。
            if !survivors
                .iter()
                .any(|saved| survivor_present(record, updated, saved))
            {
                return Err("回收备份期间保留候选发生变化，已放弃本项提交".into());
            }
            if actual_game_hashes(updated, item)?.contains(&item.candidate.hash) {
                return Err("回收备份期间游戏开始使用此候选，已放弃本项提交".into());
            }
            commit(updated)
        },
    )
}

/// 回收收尾报错后仍须区分已提交事实，内存与落盘索引必须同时确认候选已经移除。
pub(super) fn committed_after_error(
    record: &ScanRecord,
    lib: &Library,
    slot: &ResourceSlot,
    hash: &str,
) -> bool {
    slot.entry(lib)
        .is_some_and(|entry| !entry.files.iter().any(|file| file.hash == hash))
        && store::read_library_at(&record.data).is_ok_and(|saved| {
            slot.entry(&saved)
                .is_some_and(|entry| !entry.files.iter().any(|file| file.hash == hash))
        })
}

pub(crate) fn clean_task(
    app: &tauri::AppHandle,
    task_id: &str,
    input: Value,
    cancel: &AtomicBool,
) -> Result<Value, String> {
    let args: CleanArgs =
        serde_json::from_value(input).map_err(|error| format!("清理参数无效：{error}"))?;
    let record = store::get(&args.scan_id, &data_dir())?;
    let state = app.state::<AppState>();
    {
        let _guard = state.mutation.lock().map_err(|_| "库写入锁不可用")?;
        validate_selection(&record, &store::read_library_at(&record.data)?, &args)?;
    }
    let manager = app.state::<crate::tasks::TaskManager>();
    let mut removed = Vec::new();
    let mut errors = Vec::new();
    let mut warnings = Vec::new();
    let mut unprocessed = Vec::new();
    for (index, id) in args.candidate_ids.iter().enumerate() {
        if cancel.load(Ordering::Acquire) {
            unprocessed.extend_from_slice(&args.candidate_ids[index..]);
            break;
        }
        manager.update(
            app,
            task_id,
            "remove",
            "正在核对候选并移入回收站",
            index as f64,
            Some(args.candidate_ids.len() as f64),
        );
        let result = (|| {
            let _guard = state.mutation.lock().map_err(|_| "库写入锁不可用")?;
            let mut lib = store::read_library_at(&record.data)?;
            let before = crate::file_verification::library_token(&lib);
            let source = validate_item(&record, &lib, args.threshold, id)?;
            let slot = source.slot.clone();
            let hash = source.candidate.hash.clone();
            crate::tasks::commit_phase(app)?;
            let outcome = remove_one_at(&record, &mut lib, args.threshold, id, save_library);
            let committed = outcome.is_ok() || committed_after_error(&record, &lib, &slot, &hash);
            if committed {
                if let Some(delta) =
                    crate::workspace_cache::changed_slots(app, &before, &lib, &[&slot])
                {
                    manager.record_workspace_revision(task_id, delta.revision);
                } else {
                    manager.invalidate_workspace_revision(task_id);
                }
            }
            match outcome {
                Ok(trash) => Ok(trash.error),
                Err(error) if committed => {
                    Ok(Some(format!("候选已移入回收站，收尾待核对：{error}")))
                }
                Err(error) => Err(error),
            }
        })();
        match result {
            Ok(warning) => {
                removed.push(id.clone());
                if let Some(error) = warning {
                    warnings.push(json!({"id":id,"reason":error}));
                }
            }
            Err(error) => {
                if cancel.load(Ordering::Acquire) {
                    unprocessed.extend_from_slice(&args.candidate_ids[index..]);
                    break;
                }
                errors.push(json!({"id":id,"reason":error}));
            }
        }
        crate::tasks::item_boundary(app);
    }
    let status = if !unprocessed.is_empty() {
        "cancelled"
    } else if !errors.is_empty() || !warnings.is_empty() {
        "partial"
    } else {
        "completed"
    };
    Ok(
        json!({"status":status,"removedIds":removed,"errors":errors,"warnings":warnings,"notProcessed":unprocessed,
        "message":if errors.is_empty() { "候选已移入回收站，收尾诊断请查看任务结果；需要继续清理时请重新审查。" } else { "部分候选未能移入回收站，已完成项保留；请查看逐项诊断并重新审查。" }}),
    )
}
