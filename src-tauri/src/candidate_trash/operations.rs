//! 先记录恢复证据并同卷隔离，再提交既有库和游戏事务；所有回滚均拒绝覆盖外部文件。
use super::*;

pub(crate) fn remove_at(
    data: &Path,
    vault: &Path,
    lib: &mut Library,
    slot: &ResourceSlot,
    hash: &str,
    commit: impl FnOnce(&Library, bool) -> Result<(), String>,
) -> Result<TrashRecord, String> {
    regular(data)?;
    regular(vault)?;
    let before = resource(lib, slot).ok_or("候选槽位不存在")?;
    if before.disabled {
        return Err("该 Mod 已禁用，仅可启用、定位或导出".into());
    }
    let position = before
        .files
        .iter()
        .position(|f| f.hash == hash)
        .ok_or("候选不存在")?;
    if before.files.iter().filter(|f| f.hash == hash).count() != 1 {
        return Err("候选摘要重复，请先同步核对".into());
    }
    let candidate = before.files[position].clone();
    let was_active = before.active_hash.as_deref() == Some(hash);
    let data = data.canonicalize().map_err(|e| e.to_string())?;
    let vault = vault.canonicalize().map_err(|e| e.to_string())?;
    let original = vault_path(&vault, &candidate);
    let relative_path = original
        .strip_prefix(&vault)
        .map_err(|_| "候选不在资源库中")?
        .to_path_buf();
    relative(&relative_path)?;
    let source =
        evidence(&original)?.ok_or_else(|| format!("候选文件不存在：{}", original.display()))?;
    if source.hash != hash {
        return Err(format!(
            "候选内容已改变，请先同步核对：{}",
            original.display()
        ));
    }
    let mut updated = lib.clone();
    let target = get_resource(
        &mut updated,
        &slot.category,
        &slot.hero_id,
        &slot.section_key,
        &slot.canonical,
    );
    target.files.remove(position);
    if was_active {
        target.active_hash = None;
    }
    let bindings = updated
        .external_bindings
        .iter()
        .filter(|(_, b)| b.hash == hash && b.slot == *slot)
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect::<Vec<_>>();
    for (key, _) in &bindings {
        updated.external_bindings.remove(key);
    }
    let original_key = original.canonicalize().map_err(|e| e.to_string())?;
    let references = crate::candidate_management::candidates(&updated)
        .into_iter()
        .filter(|(_, f, _)| {
            vault_path(&vault, f).canonicalize().ok().as_ref() == Some(&original_key)
        })
        .map(|(s, _, _)| s)
        .collect::<Vec<_>>();
    let id = uuid::Uuid::new_v4().to_string();
    let root = data.join("recycle-bin");
    regular(&root)?;
    fs::create_dir_all(&root).map_err(|e| e.to_string())?;
    let dir = directory(&data, &id)?;
    fs::create_dir(&dir).map_err(|e| e.to_string())?;
    let backup = payload(&data, &id)?;
    crate::staging::copy_new(&original, &backup)?;
    require(&original, &source)?;
    let snapshot = evidence(&backup)?.ok_or("回收快照缺失")?;
    if snapshot.hash != source.hash {
        return Err("回收快照摘要不符".into());
    }
    let intent = Intent {
        schema: 1,
        id: id.clone(),
        data: data.clone(),
        data_identity: identity(&data)?,
        vault: vault.clone(),
        vault_identity: identity(&vault)?,
        directory_identity: identity(&dir)?,
        slot: slot.clone(),
        candidate,
        position,
        was_active,
        bindings,
        references,
        relative: relative_path,
        source,
        parent_identity: identity(original.parent().ok_or("原路径缺少父目录")?)?,
        payload: snapshot,
        before_library: token(lib)?,
        after_library: token(&updated)?,
        created_at: unix_now(),
        retry_until: unix_now() + 24 * 60 * 60,
        bytes: fs::metadata(&backup).map_err(|e| e.to_string())?.len(),
    };
    write_json(&dir.join("intent.json"), &intent, true)?;
    let mut state = Progress {
        status: "prepared".into(),
        ..Default::default()
    };
    save(&data, &id, &state)?;
    if intent.references.is_empty() {
        require(&original, &intent.source)?;
        if let Err(e) = move_new(&original, &quarantine(&intent)) {
            state.status = "aborted".into();
            state.error = Some(format!(
                "隔离失败：{}：{e}。请关闭使用该文件的程序后重试移除。",
                original.display()
            ));
            save(&data, &id, &state)?;
            return Err(state.error.unwrap());
        }
        state.status = "quarantined".into();
        if let Err(e) = save(&data, &id, &state) {
            recovery::rollback_source(&intent)?;
            return Err(format!(
                "隔离记录写入失败，原文件已回滚：{e}；材料：{}",
                dir.display()
            ));
        }
    }
    match commit(&updated, was_active) {
        Ok(()) => {}
        Err(e) => {
            // 库可能已发布而后续收尾失败，只依据完整库摘要区分提交事实。
            let actually_committed = read_library(&data)
                .and_then(|v| token(&v))
                .is_ok_and(|v| v == intent.after_library);
            if !actually_committed {
                recovery::rollback_source(&intent)?;
                state.status = "aborted".into();
                state.error = Some(e.clone());
                save(&data, &id, &state)?;
                return Err(e);
            }
            state.error = Some(format!("候选已移除，事务收尾待核对：{e}"));
        }
    }
    *lib = updated;
    state.status = "ready".into();
    save(&data, &id, &state)?;
    if let Err(e) = recovery::cleanup(&intent, lib) {
        state.status = "cleanup-pending".into();
        state.error = Some(format!(
            "候选已移除，隔离副本待收尾：{e}。请关闭使用该文件的程序后重试。"
        ));
        save(&data, &id, &state)?;
    }
    Ok(summary(&intent, &state))
}

/// 先持久记录同目录暂存身份再原子发布；提交失败只撤销仍与凭据相符的文件。
pub(crate) fn restore_at(
    data: &Path,
    vault: &Path,
    lib: &mut Library,
    id: &str,
    commit: impl FnOnce(&Library) -> Result<(), String>,
) -> Result<(), String> {
    let (intent, mut state) = load(data, vault, id)?;
    if matches!(
        state.status.as_str(),
        "restored" | "restored-pending-cleanup"
    ) {
        let target = state
            .restore_target
            .as_ref()
            .ok_or("恢复目标凭据缺失，不能确认重复恢复")?;
        require(&intent.vault.join(&intent.relative), target)?;
        if restored_candidate(lib, &intent, target) {
            return Ok(());
        }
        return Err("资源库候选与已恢复文件不符，不能确认重复恢复".into());
    }
    if !matches!(state.status.as_str(), "ready" | "cleanup-pending") {
        return Err("此回收记录尚不可恢复，请先核对中断状态".into());
    }
    require(&payload(data, id)?, &intent.payload)?;
    let destination = intent.vault.join(&intent.relative);
    let stage = restore_stage(&intent);
    regular(&destination)?;
    regular(&stage)?;
    if evidence(&stage)?.is_some() {
        return Err(format!(
            "恢复暂存已存在，需先核对中断状态：{}",
            stage.display()
        ));
    }
    let existing = evidence(&destination)?;
    if existing
        .as_ref()
        .is_some_and(|e| e.hash != intent.source.hash)
    {
        return Err(format!(
            "原位置已有不同内容，拒绝覆盖：{}",
            destination.display()
        ));
    }
    let mut updated = lib.clone();
    if resource(&updated, &intent.slot)
        .is_some_and(|r| r.files.iter().any(|f| f.hash == intent.candidate.hash))
    {
        return Err("原槽位已存在同摘要候选，请先核对候选资料".into());
    }
    for (key, binding) in &intent.bindings {
        if updated
            .external_bindings
            .get(key)
            .is_some_and(|b| b.hash != binding.hash || b.slot != binding.slot)
        {
            return Err(format!("来源映射已被占用：{key}"));
        }
        updated
            .external_bindings
            .insert(key.clone(), binding.clone());
    }
    state.status = "restoring".into();
    state.restore_before = Some(token(lib)?);
    state.restore_created = None;
    state.restore_target = None;
    state.restore_existing = existing.is_some();
    state.restore_after = None;
    save(data, id, &state)?;
    if let Some(target) = existing {
        state.restore_target = Some(target);
    } else {
        regular(destination.parent().ok_or("原位置缺少父目录")?)?;
        crate::staging::copy_new(&payload(data, id)?, &stage)?;
        let staged = evidence(&stage)?.ok_or("恢复暂存缺失")?;
        if staged.hash != intent.source.hash {
            return Err("恢复暂存摘要不符，材料已保留".into());
        }
        state.restore_created = Some(staged.clone());
        save(data, id, &state)?;
        if let Err(error) = move_new(&stage, &destination) {
            if let Err(rollback_error) = recovery::rollback_restore(&intent, &state) {
                state.error = Some(format!("发布失败：{error}；回滚需核对：{rollback_error}"));
                let _ = save(data, id, &state);
                return Err(state.error.unwrap());
            }
            state.restore_created = None;
            state.status = if recovery::has_quarantine(&intent)? {
                "cleanup-pending"
            } else {
                "ready"
            }
            .into();
            state.error = Some(error.clone());
            save(data, id, &state)?;
            return Err(error);
        }
        let published = evidence(&destination)?.ok_or("恢复目标发布后缺失")?;
        if published != staged {
            return Err("恢复目标发布后身份或摘要变化，材料已保留".into());
        }
        state.restore_target = Some(published);
        save(data, id, &state)?;
    }
    require(&payload(data, id)?, &intent.payload)?;
    let target = state.restore_target.as_ref().ok_or("恢复目标凭据缺失")?;
    if evidence(&destination)?.as_ref() != Some(target) {
        return Err("恢复目标在提交前发生变化，已保留记录".into());
    }
    let mut file = intent.candidate.clone();
    file.fs_identity = identity(&destination)?;
    let resource = get_resource(
        &mut updated,
        &intent.slot.category,
        &intent.slot.hero_id,
        &intent.slot.section_key,
        &intent.slot.canonical,
    );
    resource
        .files
        .insert(intent.position.min(resource.files.len()), file);
    state.restore_after = Some(token(&updated)?);
    save(data, id, &state)?;
    if let Err(e) = commit(&updated) {
        let committed = read_library(data).is_ok_and(|persisted| {
            token(&persisted).ok() == state.restore_after
                && restored_candidate(&persisted, &intent, target)
                && evidence(&destination).ok().flatten().as_ref() == Some(target)
        });
        if !committed {
            recovery::rollback_restore(&intent, &state)?;
            state.restore_created = None;
            state.status = if recovery::has_quarantine(&intent)? {
                "cleanup-pending"
            } else {
                "ready"
            }
            .into();
            state.error = Some(e.clone());
            save(data, id, &state)?;
            return Err(e);
        }
    } else {
        let persisted = read_library(data)?;
        if token(&persisted)? != state.restore_after.as_deref().unwrap_or_default()
            || !restored_candidate(&persisted, &intent, target)
            || evidence(&destination)?.as_ref() != Some(target)
        {
            return Err("恢复提交返回成功，但库或目标文件与持久凭据不符".into());
        }
    }
    *lib = updated;
    state.status = if recovery::has_quarantine(&intent)? {
        "restored-pending-cleanup"
    } else {
        "restored"
    }
    .into();
    state.error = None;
    save(data, id, &state)
}
