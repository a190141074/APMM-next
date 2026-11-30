//! 候选归属只移动 Vault 或调整共享引用，并与索引提交一起回滚。
use super::*;

/// 目标已存在时补空信息；索引提交失败时回滚两个库文件。预设哈希和历史名称保持不变。
pub(crate) fn move_candidate(
    lib: &mut Library,
    vault: &Path,
    from: &ResourceSlot,
    hash: &str,
    to: &ResourceSlot,
    manual: bool,
    commit: impl FnOnce(&Library) -> Result<(), String>,
) -> Result<(), String> {
    if !to.valid() {
        return Err("请选择现有有效槽位".into());
    }
    if from.section_key == "temporary"
        && get_resource(
            lib,
            &from.category,
            &from.hero_id,
            &from.section_key,
            &from.canonical,
        )
        .disabled
    {
        return Err("请先启用临时候选再归类".into());
    }
    let candidate =
        |slot: &ResourceSlot| slot.entry(lib)?.files.iter().find(|file| file.hash == hash);
    let Some(mut entry) = candidate(from).cloned() else {
        if manual
            && candidate(to).is_some_and(|f| {
                f.classification.manual
                    && sha256_file(&vault_path(vault, f)).ok().as_deref() == Some(hash)
            })
        {
            // 上一次提交已完成但响应丢失，复核目标后可安全返回。
            return Ok(());
        }
        return Err("源候选不存在，请刷新资源列表".into());
    };
    let before = lib.clone();
    let old = vault_path(vault, &entry)
        .canonicalize()
        .map_err(|e| e.to_string())?;
    let root = vault.canonicalize().map_err(|e| e.to_string())?;
    if !old.starts_with(&root) || sha256_file(&old)? != hash {
        return Err("候选路径或内容校验失败".into());
    }
    image_import::validate_png(&old)?;
    entry.classification.manual = manual;
    if entry.classification.original_name.is_empty() {
        entry.classification.original_name = entry.source_name.clone();
    }
    entry.classification.confirmed_rule = parse_filename(&entry.classification.original_name)
        .map(|p| rule_key(&ResourceSlot::from_parsed(&p)));
    entry.classification.pending = None;
    if from == to {
        *file_mut(lib, from, hash)? = entry;
        if let Err(e) = commit(lib) {
            *lib = before;
            return Err(e);
        }
        return Ok(());
    }
    let duplicate = get_resource(
        lib,
        &to.category,
        &to.hero_id,
        &to.section_key,
        &to.canonical,
    )
    .files
    .iter()
    .find(|f| f.hash == hash)
    .cloned();
    let (dest, rel) = if let Some(f) = &duplicate {
        (vault_path(vault, f), f.rel_path.clone())
    } else {
        place_in_vault(
            vault,
            &to.category,
            &to.hero_id,
            &to.section_key,
            &format!("{}{}", to.canonical, entry.ext),
            hash,
            &entry.ext,
        )?
    };
    // 多个旧槽位可能引用同一个 Vault 文件；先核对规范路径，避免误删仍被使用的副本。
    let shared_source = [&lib.heroes, &lib.monsters]
        .into_iter()
        .flat_map(|map| map.values())
        .flat_map(|hero| hero.sections.values())
        .flat_map(|section| section.resources.values())
        .flat_map(|resource| &resource.files)
        .filter(|file| file.hash == hash)
        .filter(|file| vault_path(vault, file).canonicalize().ok().as_ref() == Some(&old))
        .nth(1)
        .is_some();
    let same_path = dest.canonicalize().ok().as_ref() == Some(&old);
    let stage = staging::create("classify")?;
    let backup = stage.join("source.png");
    let mut created = false;
    let mut source_removed = false;
    let result = (|| {
        if duplicate.is_some() && sha256_file(&dest)? != hash {
            return Err("目标候选损坏，请先修复".into());
        }
        if !same_path {
            // 暂存位于工作盘，资源库可能在另一卷；校验复制后再移除源，不能跨盘 rename。
            if !dest.exists() {
                staging::copy_new(&old, &dest)?;
                created = true;
            }
            if sha256_file(&dest)? != hash {
                return Err("目标文件内容冲突，请重新同步".into());
            }
            if !shared_source {
                staging::copy_new(&old, &backup)?;
                if sha256_file(&backup)? != hash || sha256_file(&old)? != hash {
                    return Err("候选在归类前发生变化".into());
                }
                fs::remove_file(&old).map_err(|e| e.to_string())?;
                source_removed = true;
            }
        }
        let source_slot = get_resource(
            lib,
            &from.category,
            &from.hero_id,
            &from.section_key,
            &from.canonical,
        );
        source_slot.files.retain(|f| f.hash != hash);
        if source_slot.active_hash.as_deref() == Some(hash) {
            source_slot.active_hash = None;
            source_slot.disabled = false;
            // 刚应用的文件可能尚未被监听器登记，下一次扫描应认识它已移动的库归属。
            lib.external_bindings.insert(
                format!("{}{}", from.canonical, entry.ext),
                ExternalBinding {
                    hash: hash.into(),
                    slot: to.clone(),
                },
            );
        }
        if let Some(target) = get_resource(
            lib,
            &to.category,
            &to.hero_id,
            &to.section_key,
            &to.canonical,
        )
        .files
        .iter_mut()
        .find(|f| f.hash == hash)
        {
            target.info.fill_empty(&entry.info);
            target.classification = entry.classification.clone();
        } else {
            entry.rel_path = rel;
            entry.fs_identity = crate::directory_files::file_identity(&dest).unwrap_or_default();
            get_resource(
                lib,
                &to.category,
                &to.hero_id,
                &to.section_key,
                &to.canonical,
            )
            .files
            .push(entry);
        }
        for binding in lib.external_bindings.values_mut() {
            if binding.hash == hash && binding.slot == *from {
                binding.slot = to.clone();
            }
        }
        // 未识别游戏文件的原始名称绑定归属，重复扫描只同步存在状态，不将归属误判为应用。
        if from.section_key == "temporary" {
            let name = file_mut(lib, to, hash)?
                .classification
                .original_name
                .clone();
            lib.external_bindings.insert(
                name,
                ExternalBinding {
                    hash: hash.into(),
                    slot: to.clone(),
                },
            );
        }
        commit(lib)
    })();
    if result.is_err() {
        if created {
            let _ = fs::remove_file(&dest);
        }
        if source_removed {
            staging::copy_new(&backup, &old)
                .map_err(|e| format!("归类回滚失败：{e}；备份 {}", backup.display()))?;
        }
        *lib = before;
    }
    let _ = staging::remove(stage);
    result
}
