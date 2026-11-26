//! 中断恢复先核对库摘要与所有权；清理仅针对同目录隔离副本，回收载荷始终保留。
use super::*;

pub(super) fn has_quarantine(intent: &Intent) -> Result<bool, String> {
    if !intent.references.is_empty() {
        return Ok(false);
    }
    let path = quarantine(intent);
    regular(&path)?;
    match fs::symlink_metadata(&path) {
        Ok(_) => Ok(true),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(e) => Err(e.to_string()),
    }
}
/// 未提交操作只把同一身份的源文件移回空位置，绝不覆盖用户后来写入的内容。
pub(super) fn rollback_source(intent: &Intent) -> Result<(), String> {
    if !intent.references.is_empty() {
        return Ok(());
    }
    let source = intent.vault.join(&intent.relative);
    let held = quarantine(intent);
    if !has_quarantine(intent)? {
        require(&source, &intent.source)?;
        return Ok(());
    }
    if identity(source.parent().ok_or("原路径缺少父目录")?)? != intent.parent_identity {
        return Err("原父目录身份已变化，回滚材料已保留".into());
    }
    require(&held, &intent.source)?;
    if let Some(existing) = evidence(&source)? {
        if existing == intent.source {
            return Err(format!(
                "原文件与隔离副本同时存在，需核对：{}",
                held.display()
            ));
        }
        return Err(format!("原位置已被占用，回滚未覆盖：{}", source.display()));
    }
    move_new(&held, &source)
}

/// 仅撤销本次带有持久身份凭据的恢复文件，目标或暂存被替换时保留现场。
pub(super) fn rollback_restore(intent: &Intent, state: &Progress) -> Result<(), String> {
    let stage = restore_stage(intent);
    let destination = intent.vault.join(&intent.relative);
    let Some(created) = &state.restore_created else {
        if evidence(&stage)?.is_some()
            || (!state.restore_existing && evidence(&destination)?.is_some())
        {
            return Err("恢复文件缺少身份凭据，已保留现场供核对".into());
        }
        return Ok(());
    };
    let mut owned = Vec::new();
    for path in [&stage, &destination] {
        if let Some(actual) = evidence(path)? {
            if &actual != created {
                return Err(format!("恢复文件身份已变化，保留现场：{}", path.display()));
            }
            owned.push(path);
        }
    }
    for path in owned {
        require(path, created)?;
        fs::remove_file(path).map_err(|error| format!("{}：{error}", path.display()))?;
    }
    Ok(())
}
pub(super) fn cleanup(intent: &Intent, lib: &Library) -> Result<(), String> {
    if !has_quarantine(intent)? {
        return Ok(());
    }
    if identity(&intent.data)? != intent.data_identity
        || identity(&intent.vault)? != intent.vault_identity
        || identity(&directory(&intent.data, &intent.id)?)? != intent.directory_identity
    {
        return Err("回收根或记录身份已变化，隔离副本继续保留".into());
    }
    // 删除隔离副本前必须再次确认独立恢复载荷仍然完整。
    require(&payload(&intent.data, &intent.id)?, &intent.payload)?;
    let path = quarantine(intent);
    if identity(path.parent().ok_or("隔离路径缺少父目录")?)? != intent.parent_identity {
        return Err("隔离父目录身份已变化".into());
    }
    if crate::candidate_management::candidates(lib)
        .iter()
        .any(|(_, file, _)| vault_path(&intent.vault, file) == path)
    {
        return Err(format!(
            "隔离文件仍被候选引用，拒绝清理：{}",
            path.display()
        ));
    }
    require(&path, &intent.source)?;
    fs::remove_file(&path).map_err(|e| format!("{}：{e}", path.display()))
}

/// 启动时先完成资源事务恢复，再在 Vault 扫描之前调用；不自动恢复已删除的候选。
pub(crate) fn recover_at(data: &Path, vault: &Path, lib: &Library) -> Result<(), String> {
    for id in ids(data)? {
        let record_dir = directory(data, &id)?;
        regular(&record_dir)?;
        // 未写入意图前不会改动源文件；准备失败的快照继续保留并由列表报告。
        if !record_dir.join("intent.json").exists() {
            continue;
        }
        let (intent, mut state) = load(data, vault, &id)?;
        match state.status.as_str() {
            "prepared" | "quarantined" => {
                require(&payload(data, &id)?, &intent.payload)?;
                let current = token(lib)?;
                if current == intent.before_library {
                    rollback_source(&intent)?;
                    state.status = "aborted".into();
                    state.error = Some("移除在库提交前中断，已回滚原文件。".into());
                } else if current == intent.after_library {
                    state.status = if has_quarantine(&intent)? {
                        "cleanup-pending"
                    } else {
                        "ready"
                    }
                    .into();
                    state.error = has_quarantine(&intent)?
                        .then(|| "移除已经提交；隔离副本仍保留，请核对后重试收尾。".into());
                } else {
                    return Err(format!(
                        "候选回收的库提交证据不符，材料已保留：{}",
                        directory(data, &id)?.display()
                    ));
                }
                save(data, &id, &state)?;
            }
            "restoring" => {
                let current = token(lib)?;
                if state.restore_after.as_deref() == Some(current.as_str()) {
                    let target = state
                        .restore_target
                        .as_ref()
                        .ok_or("恢复提交凭据缺失，材料已保留")?;
                    require(&intent.vault.join(&intent.relative), target)?;
                    if !restored_candidate(lib, &intent, target) {
                        return Err("恢复库记录与目标文件身份不符，材料已保留".into());
                    }
                    state.status = if has_quarantine(&intent)? {
                        "restored-pending-cleanup"
                    } else {
                        "restored"
                    }
                    .into();
                    state.error = None;
                } else if state.restore_before.as_deref() == Some(current.as_str()) {
                    rollback_restore(&intent, &state)?;
                    state.status = if has_quarantine(&intent)? {
                        "cleanup-pending"
                    } else {
                        "ready"
                    }
                    .into();
                    state.error = Some("候选恢复未提交，已撤销本次创建的文件。".into());
                } else {
                    return Err("候选恢复的库提交证据不符，材料已保留".into());
                }
                save(data, &id, &state)?;
            }
            "ready" | "restored" if has_quarantine(&intent)? => {
                state.status = if state.status == "restored" {
                    "restored-pending-cleanup"
                } else {
                    "cleanup-pending"
                }
                .into();
                state.error = Some("隔离副本尚未收尾，恢复载荷继续保留。".into());
                save(data, &id, &state)?;
            }
            "ready" | "cleanup-pending" | "aborted" | "restored" | "restored-pending-cleanup" => {}
            _ => return Err("候选回收状态无效，材料已保留".into()),
        }
    }
    Ok(())
}

/// 显式重试受 24 小时凭据及根、父目录、文件身份共同约束，过期材料仍可供恢复。
/// 已完成且没有隔离副本的记录直接返回，不重复修改文件。
pub(crate) fn retry_cleanup_at(
    data: &Path,
    vault: &Path,
    lib: &Library,
    id: &str,
) -> Result<(), String> {
    let (intent, mut state) = load(data, vault, id)?;
    if matches!(state.status.as_str(), "ready" | "restored") && !has_quarantine(&intent)? {
        return Ok(());
    }
    if !matches!(
        state.status.as_str(),
        "cleanup-pending" | "restored-pending-cleanup"
    ) {
        return Err("此记录没有可重试的收尾操作".into());
    }
    if unix_now() > intent.retry_until {
        return Err("重试凭据已过期，恢复载荷继续保留".into());
    }
    require(&payload(data, id)?, &intent.payload)?;
    if let Err(e) = cleanup(&intent, lib) {
        state.error = Some(e.clone());
        save(data, id, &state)?;
        return Err(e);
    }
    state.status = if state.status == "restored-pending-cleanup" {
        "restored"
    } else {
        "ready"
    }
    .into();
    state.error = None;
    save(data, id, &state)
}
