//! 恢复先校验整批，再按未提交回滚或已提交收尾；任何外部换件都保留证据。
use super::*;

impl Journal {
    pub(super) fn load(directory: &Path) -> Result<Self, String> {
        regular(directory)?;
        let directory = directory.canonicalize().map_err(|e| e.to_string())?;
        let plan: Plan = read_record(&directory.join("plan.json"))?;
        if plan.version != 1
            || uuid::Uuid::parse_str(&plan.id).is_err()
            || directory.file_name().and_then(|s| s.to_str()) != Some("pending")
        {
            return Err("资源恢复格式或事务身份无效".into());
        }
        let mut slots = HashSet::new();
        let mut names = HashSet::new();
        let mut indexes = HashSet::new();
        for slot in &plan.slots {
            leaf(&slot.canonical)?;
            if slot.after_hash.as_ref() != slot.source.as_ref().map(|s| &s.file.hash) {
                return Err("恢复记录源摘要不符".into());
            }
            if !slots.insert(slot.canonical.to_ascii_lowercase()) {
                return Err("恢复记录含重复槽位".into());
            }
            for old in &slot.old {
                leaf(&old.name)?;
                if old.before.hash != old.snapshot.hash {
                    return Err("恢复记录备份摘要不符".into());
                }
                let visible = old.name.strip_suffix(".disabled").unwrap_or(&old.name);
                let stem = visible.rsplit_once('.').map(|(a, _)| a).unwrap_or(visible);
                if stem != slot.canonical
                    || !names.insert(old.name.to_ascii_lowercase())
                    || !indexes.insert(old.index)
                {
                    return Err("恢复记录含非法旧文件映射".into());
                }
            }
        }
        Ok(Self {
            directory: directory.to_path_buf(),
            plan,
        })
    }

    pub(super) fn validate_roots(&self) -> Result<(), String> {
        let plan = &self.plan;
        if !plan.data_root.is_absolute()
            || !plan.game_root.is_absolute()
            || plan.data_root.starts_with(&plan.game_root)
            || plan.game_root.starts_with(&plan.data_root)
        {
            return Err("资源恢复根边界无效".into());
        }
        if identity(&plan.data_root)? != plan.data_identity
            || identity(&plan.game_root)? != plan.game_identity
        {
            return Err("资源恢复目录已被替换".into());
        }
        if self.directory.parent() != Some(root(&plan.data_root).as_path()) {
            return Err("资源恢复记录不属于当前数据根".into());
        }
        regular(&self.directory)?;
        let mut known = [
            "plan.json",
            "prepared.json",
            "library.json",
            "committed.json",
            "rolled-back.json",
            "cleanup.json",
        ]
        .into_iter()
        .map(String::from)
        .collect::<HashSet<_>>();
        for old in plan.slots.iter().flat_map(|s| &s.old) {
            known.insert(format!("backup-{}", old.index));
        }
        for entry in fs::read_dir(&self.directory).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            regular(&entry.path())?;
            if !known.contains(entry.file_name().to_string_lossy().as_ref())
                || !entry.file_type().map_err(|e| e.to_string())?.is_file()
            {
                return Err("资源恢复目录含未知或未完成记录，已保留".into());
            }
        }
        let cleanup = self.directory.join("cleanup.json");
        if cleanup.exists() {
            let marker: Finished = read_record(&cleanup)?;
            if marker.id != plan.id {
                return Err("资源收尾标记身份不符".into());
            }
        }
        let game_stage = stage(plan);
        regular(&game_stage)?;
        if game_stage.exists() {
            if identity(&game_stage)? != plan.stage_identity {
                return Err("资源事务暂存目录已被替换".into());
            }
        } else if !self.directory.join("cleanup.json").exists() {
            return Err("资源事务暂存目录缺失，已保留记录".into());
        }
        Ok(())
    }

    fn prepared(&self) -> Result<Option<Prepared>, String> {
        let path = self.directory.join("prepared.json");
        if !path.exists() {
            return Ok(None);
        }
        let prepared: Prepared = read_record(&path)?;
        self.validate(&prepared)?;
        Ok(Some(prepared))
    }

    pub(super) fn committed(&self) -> Result<bool, String> {
        let committed = self.directory.join("committed.json");
        let marked = if committed.exists() {
            let marker: Finished = read_record(&committed)?;
            if marker.id != self.plan.id {
                return Err("资源提交标记身份不符".into());
            }
            true
        } else {
            false
        };
        let receipt = self.directory.join("library.json");
        if !receipt.exists() {
            return Ok(marked);
        }
        let receipt: LibraryReceipt = read_record(&receipt)?;
        if receipt.target != self.plan.data_root.join("library.json")
            || receipt.temp != self.plan.data_root.join("library.json.part")
        {
            return Err("资源恢复库目标不符".into());
        }
        if let Some(actual) = fingerprint(&receipt.temp)? {
            if actual != receipt.after {
                return Err("库暂存发生外部改变".into());
            }
        }
        if let Some(actual) = fingerprint(&receipt.target.with_extension("json.bak"))? {
            if Some(&actual) != receipt.before.as_ref()
                && Some(&actual) != receipt.backup_before.as_ref()
            {
                return Err("库备份发生外部改变".into());
            }
        }
        let actual = fingerprint(&receipt.target)?;
        if actual.as_ref() == Some(&receipt.after) {
            return Ok(true);
        }
        if marked {
            return Err("已提交库发生外部改变，已保留资源恢复材料".into());
        }
        if actual == receipt.before {
            return Ok(false);
        }
        if actual.is_none() {
            if let Some(before) = &receipt.before {
                require(&receipt.target.with_extension("json.bak"), before)?;
                return Ok(false);
            }
        }
        Err("库提交证据与实际文件不符，已保留恢复材料".into())
    }

    pub(super) fn preflight(
        &self,
        prepared: Option<&Prepared>,
        committed: bool,
        rolled_back: bool,
    ) -> Result<(), String> {
        self.validate_roots()?;
        let cleanup = self.directory.join("cleanup.json").exists();
        let mut owned = HashMap::new();
        for (index, slot) in self.plan.slots.iter().enumerate() {
            let after = prepared.and_then(|p| p.files[index].as_ref());
            let current = files_for_slot(&self.plan.game_root, &slot.canonical)?;
            for file in &current {
                let name = file
                    .file_name()
                    .and_then(|s| s.to_str())
                    .ok_or("恢复目标文件名无效")?;
                let actual = fingerprint(file)?.ok_or("恢复检查时文件消失")?;
                let is_before = slot
                    .old
                    .iter()
                    .any(|old| old.name == name && old.before == actual);
                let is_after = name == format!("{}.png", slot.canonical) && after == Some(&actual);
                if (committed && !is_after)
                    || (rolled_back && !is_before)
                    || (!committed && !rolled_back && !is_before && !is_after)
                {
                    return Err(format!(
                        "游戏文件发生外部改变，需人工核对：{}",
                        file.display()
                    ));
                }
            }
            if committed {
                if after.is_some()
                    && (current.len() != 1
                        || fingerprint(
                            &self.plan.game_root.join(format!("{}.png", slot.canonical)),
                        )?
                        .as_ref()
                            != after)
                {
                    return Err("已提交游戏文件缺失或被替换".into());
                }
                if after.is_none() && !current.is_empty() {
                    return Err("已清除槽位被外部文件占用".into());
                }
            }
            for old in &slot.old {
                require(
                    &self.directory.join(format!("backup-{}", old.index)),
                    &old.snapshot,
                )?;
                let original = self.plan.game_root.join(&old.name);
                let saved = stage(&self.plan).join(old_name(old.index));
                if let Some(actual) = fingerprint(&saved)? {
                    if actual != old.before {
                        return Err("同卷旧文件备份已改变".into());
                    }
                    owned.insert(old_name(old.index), old.before.clone());
                } else if !committed && fingerprint(&original)?.as_ref() != Some(&old.before) {
                    return Err("原文件与同卷备份同时缺失，拒绝覆盖".into());
                } else if committed && !cleanup {
                    return Err("已提交事务缺失原文件备份".into());
                }
                if rolled_back {
                    require(&original, &old.before)?;
                }
            }
            let pending = stage(&self.plan).join(new_name(index));
            if let Some(actual) = fingerprint(&pending)? {
                if let Some(after) = after {
                    if &actual != after {
                        return Err("待发布资源发生外部改变".into());
                    }
                } else if Some(&actual.hash) != slot.after_hash.as_ref() {
                    return Err("未完成的资源暂存需人工核对".into());
                }
                owned.insert(new_name(index), actual);
            }
        }
        if stage(&self.plan).exists() {
            for entry in fs::read_dir(stage(&self.plan)).map_err(|e| e.to_string())? {
                let entry = entry.map_err(|e| e.to_string())?;
                let name = entry.file_name().to_string_lossy().into_owned();
                let expected = owned.get(&name).ok_or("事务暂存含未知文件，已保留")?;
                require(&entry.path(), expected)?;
            }
        }
        Ok(())
    }

    fn rollback(&self, prepared: Option<&Prepared>) -> Result<(), String> {
        for (index, slot) in self.plan.slots.iter().enumerate().rev() {
            if let Some(after) = prepared.and_then(|p| p.files[index].as_ref()) {
                let target = self.plan.game_root.join(format!("{}.png", slot.canonical));
                if fingerprint(&target)?.as_ref() == Some(after) {
                    require(&target, after)?;
                    fs::remove_file(target).map_err(|e| e.to_string())?;
                }
            }
            for old in &slot.old {
                let target = self.plan.game_root.join(&old.name);
                if fingerprint(&target)?.as_ref() == Some(&old.before) {
                    continue;
                }
                let saved = stage(&self.plan).join(old_name(old.index));
                require(&saved, &old.before)?;
                if fingerprint(&target)?.is_some() {
                    return Err("回滚目标被外部文件占用".into());
                }
                move_new(&saved, &target)?;
            }
        }
        let receipt = self.directory.join("library.json");
        if receipt.exists() {
            let receipt: LibraryReceipt = read_record(&receipt)?;
            if fingerprint(&receipt.target)?.is_none() {
                if let Some(before) = receipt.before {
                    let backup = receipt.target.with_extension("json.bak");
                    require(&backup, &before)?;
                    move_new(&backup, &receipt.target)?;
                }
            }
        }
        write_record(
            &self.directory.join("rolled-back.json"),
            &Finished {
                id: self.plan.id.clone(),
            },
        )
    }

    fn cleanup(&self) -> Result<(), String> {
        let cleanup = self.directory.join("cleanup.json");
        if !cleanup.exists() {
            write_record(
                &cleanup,
                &Finished {
                    id: self.plan.id.clone(),
                },
            )?;
        }
        self.validate_roots()?;
        let receipt_path = self.directory.join("library.json");
        if receipt_path.exists() {
            let receipt: LibraryReceipt = read_record(&receipt_path)?;
            if fingerprint(&receipt.temp)?.as_ref() == Some(&receipt.after) {
                require(&receipt.temp, &receipt.after)?;
                fs::remove_file(&receipt.temp).map_err(|e| e.to_string())?;
            }
            let backup = receipt.target.with_extension("json.bak");
            if let Some(before) = receipt.before {
                if fingerprint(&backup)?.as_ref() == Some(&before) {
                    require(&backup, &before)?;
                    fs::remove_file(backup).map_err(|e| e.to_string())?;
                }
            }
        }
        let game_stage = stage(&self.plan);
        if game_stage.exists() {
            for entry in fs::read_dir(&game_stage).map_err(|e| e.to_string())? {
                let entry = entry.map_err(|e| e.to_string())?;
                regular(&entry.path())?;
                fs::remove_file(entry.path()).map_err(|e| e.to_string())?;
            }
            fs::remove_dir(game_stage).map_err(|e| e.to_string())?;
        }
        // 先原子移出待恢复集合，再清理自己的收尾目录，清理中断不会成为坏 journal。
        let history = self.plan.data_root.join("resource-transaction-history");
        regular(&history)?;
        ensure_dir(&history).map_err(|e| e.to_string())?;
        let archived = history.join(&self.plan.id);
        if archived.exists() {
            return Err("资源收尾目录已被占用".into());
        }
        fs::rename(&self.directory, &archived).map_err(|e| e.to_string())?;
        // 只清理已核验记录与备份；失败残留留在 history，不阻止新的资源事务。
        for old in self.plan.slots.iter().flat_map(|s| &s.old) {
            let _ = fs::remove_file(archived.join(format!("backup-{}", old.index)));
        }
        for name in [
            "plan.json",
            "prepared.json",
            "library.json",
            "committed.json",
            "rolled-back.json",
            "cleanup.json",
        ] {
            let _ = fs::remove_file(archived.join(name));
        }
        let _ = fs::remove_dir(&archived);
        Ok(())
    }
}

pub(super) fn recover(data: &Path) -> Result<usize, String> {
    regular(data)?;
    let journal_root = root(data);
    regular(&journal_root)?;
    if !journal_root.exists() {
        return Ok(0);
    }
    let canonical = data.canonicalize().map_err(|e| e.to_string())?;
    let mut count = 0;
    let entries = fs::read_dir(&journal_root)
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    for entry in entries {
        let journal = Journal::load(&entry.path())?;
        if journal.plan.data_root != canonical {
            return Err("资源恢复数据根不符".into());
        }
        let prepared = journal.prepared()?;
        let committed = journal.committed()?;
        let rolled_path = journal.directory.join("rolled-back.json");
        let rolled_back = if rolled_path.exists() {
            let marker: Finished = read_record(&rolled_path)?;
            if marker.id != journal.plan.id {
                return Err("资源回滚标记身份不符".into());
            }
            true
        } else {
            false
        };
        journal.preflight(prepared.as_ref(), committed, rolled_back)?;
        if !committed && !rolled_back {
            journal.rollback(prepared.as_ref())?;
        }
        checkpoint("before-cleanup")?;
        journal.cleanup()?;
        count += 1;
    }
    Ok(count)
}
