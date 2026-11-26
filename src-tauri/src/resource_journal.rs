//! 普通资源批应用的持久意图与同卷发布计划；不与迁移或更新 journal 共用状态机。
use crate::*;
mod paths;
mod recovery;
#[cfg(test)]
#[path = "../../test/rust/resource_journal/tests.rs"]
mod tests;
use paths::*;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Fingerprint {
    identity: String,
    hash: String,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct OldFile {
    name: String,
    before: Fingerprint,
    snapshot: Fingerprint,
    index: usize,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Slot {
    canonical: String,
    old: Vec<OldFile>,
    after_hash: Option<String>,
    source: Option<SourceEvidence>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct SourceEvidence {
    path: PathBuf,
    file: Fingerprint,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Plan {
    version: u32,
    id: String,
    data_root: PathBuf,
    data_identity: String,
    game_root: PathBuf,
    game_identity: String,
    stage_identity: String,
    slots: Vec<Slot>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Prepared {
    files: Vec<Option<Fingerprint>>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct LibraryReceipt {
    target: PathBuf,
    temp: PathBuf,
    before: Option<Fingerprint>,
    backup_before: Option<Fingerprint>,
    after: Fingerprint,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Finished {
    id: String,
}

pub(crate) struct Journal {
    directory: PathBuf,
    plan: Plan,
}

fn root(data: &Path) -> PathBuf {
    data.join("resource-transactions")
}
fn stage(plan: &Plan) -> PathBuf {
    plan.game_root.join(".apmm-resource-transaction")
}
fn new_name(index: usize) -> String {
    format!("new-{index}")
}
fn old_name(index: usize) -> String {
    format!("old-{index}")
}

impl Journal {
    /// 在游戏文件发生任何修改前记录整批旧状态、备份和新载荷摘要。
    pub(crate) fn begin(
        data: &Path,
        game: &Path,
        items: &[(String, Option<PathBuf>)],
    ) -> Result<Self, String> {
        regular(data)?;
        regular(game)?;
        ensure_dir(data).map_err(|e| e.to_string())?;
        ensure_dir(game).map_err(|e| e.to_string())?;
        let data = data.canonicalize().map_err(|e| e.to_string())?;
        let game = game.canonicalize().map_err(|e| e.to_string())?;
        if game.starts_with(&data) || data.starts_with(&game) {
            return Err("游戏与数据目录不能互相包含".into());
        }
        let journal_root = root(&data);
        regular(&journal_root)?;
        ensure_dir(&journal_root).map_err(|e| e.to_string())?;
        if fs::read_dir(&journal_root)
            .map_err(|e| e.to_string())?
            .next()
            .is_some()
        {
            return Err(format!(
                "存在未收尾的资源事务，请先恢复：{}",
                journal_root.display()
            ));
        }
        let mut seen = HashSet::new();
        for (canonical, source) in items {
            leaf(canonical)?;
            if !seen.insert(canonical.to_ascii_lowercase()) {
                return Err("同一批次包含重复应用槽位".into());
            }
            if let Some(source) = source {
                if fingerprint(source)?.is_none() {
                    return Err("资源源文件缺失".into());
                }
            }
        }
        let id = uuid::Uuid::new_v4().to_string();
        let game_stage = game.join(".apmm-resource-transaction");
        regular(&game_stage)?;
        if game_stage.exists() {
            return Err("游戏目录存在未收尾的资源事务，拒绝开始新批次".into());
        }
        // 固定目录以 create_dir 的排他性跨进程序列化，同一游戏根也只有一个发布者。
        let directory = journal_root.join("pending");
        fs::create_dir(&directory).map_err(|e| e.to_string())?;
        fs::create_dir(&game_stage).map_err(|e| e.to_string())?;
        let mut slots = Vec::new();
        let mut next = 0;
        for (canonical, source) in items {
            let mut old = Vec::new();
            for original in files_for_slot(&game, canonical)? {
                let before = fingerprint(&original)?.ok_or("备份时原文件消失")?;
                let snapshot_path = directory.join(format!("backup-{next}"));
                fs::copy(&original, &snapshot_path).map_err(|e| e.to_string())?;
                sync(&snapshot_path)?;
                let snapshot = fingerprint(&snapshot_path)?.ok_or("资源备份丢失")?;
                require(&original, &before)?;
                if snapshot.hash != before.hash {
                    return Err("资源备份摘要不符".into());
                }
                old.push(OldFile {
                    name: original
                        .file_name()
                        .ok_or("原文件名无效")?
                        .to_string_lossy()
                        .into(),
                    before,
                    snapshot,
                    index: next,
                });
                next += 1;
            }
            let source = source
                .as_ref()
                .map(|p| {
                    Ok::<_, String>(SourceEvidence {
                        path: p.canonicalize().map_err(|e| e.to_string())?,
                        file: fingerprint(p)?.ok_or("源文件消失")?,
                    })
                })
                .transpose()?;
            slots.push(Slot {
                canonical: canonical.clone(),
                old,
                after_hash: source.as_ref().map(|s| s.file.hash.clone()),
                source,
            });
        }
        let plan = Plan {
            version: 1,
            id,
            data_identity: identity(&data)?,
            data_root: data,
            game_identity: identity(&game)?,
            game_root: game,
            stage_identity: identity(&game_stage)?,
            slots,
        };
        let journal = Self { directory, plan };
        write_record(&journal.directory.join("plan.json"), &journal.plan)?;
        checkpoint("intent")?;
        let mut files = Vec::new();
        for (index, (_, source)) in items.iter().enumerate() {
            let file = if let Some(source) = source {
                require(
                    source,
                    &journal.plan.slots[index]
                        .source
                        .as_ref()
                        .ok_or("缺少源文件证据")?
                        .file,
                )?;
                let pending = game_stage.join(new_name(index));
                fs::copy(source, &pending).map_err(|e| e.to_string())?;
                sync(&pending)?;
                let file = fingerprint(&pending)?.ok_or("准备后的资源文件丢失")?;
                if Some(&file.hash) != journal.plan.slots[index].after_hash.as_ref() {
                    return Err("准备期间源文件已改变".into());
                }
                Some(file)
            } else {
                None
            };
            files.push(file);
        }
        write_record(
            &journal.directory.join("prepared.json"),
            &Prepared { files },
        )?;
        checkpoint("staged")?;
        Ok(journal)
    }

    /// 按持久计划重命名旧件和新件，固定名称覆盖每个崩溃空窗。
    pub(crate) fn publish(&self) -> Result<(), String> {
        let prepared: Prepared = read_record(&self.directory.join("prepared.json"))?;
        self.validate(&prepared)?;
        self.preflight(Some(&prepared), false, false)?;
        for (index, slot) in self.plan.slots.iter().enumerate() {
            for old in &slot.old {
                let original = self.plan.game_root.join(&old.name);
                require(&original, &old.before)?;
                let saved = stage(&self.plan).join(old_name(old.index));
                if saved.exists() {
                    return Err("资源备份移动目标已被占用".into());
                }
                checkpoint(&format!("before-old-{}", old.index))?;
                move_new(&original, &saved)?;
                checkpoint(&format!("after-old-{}", old.index))?;
            }
            if let Some(file) = &prepared.files[index] {
                let pending = stage(&self.plan).join(new_name(index));
                require(&pending, file)?;
                let target = self.plan.game_root.join(format!("{}.png", slot.canonical));
                if fingerprint(&target)?.is_some() {
                    return Err("应用目标被外部文件占用".into());
                }
                move_new(&pending, &target)?;
            }
            checkpoint(&format!("after-slot-{index}"))?;
        }
        Ok(())
    }

    pub(crate) fn directory(&self) -> &Path {
        &self.directory
    }

    fn validate(&self, prepared: &Prepared) -> Result<(), String> {
        self.validate_roots()?;
        if prepared.files.len() != self.plan.slots.len() {
            return Err("资源发布记录数量不符".into());
        }
        for (slot, file) in self.plan.slots.iter().zip(&prepared.files) {
            if slot.after_hash.as_deref() != file.as_ref().map(|f| f.hash.as_str()) {
                return Err("资源发布记录摘要不符".into());
            }
        }
        Ok(())
    }
}

fn files_for_slot(game: &Path, canonical: &str) -> Result<Vec<PathBuf>, String> {
    let mut result = Vec::new();
    for entry in fs::read_dir(game).map_err(|e| e.to_string())? {
        let entry = entry.map_err(|e| e.to_string())?;
        let name = entry.file_name().to_string_lossy().into_owned();
        let visible = name.strip_suffix(".disabled").unwrap_or(&name);
        let stem = visible.rsplit_once('.').map(|(a, _)| a).unwrap_or(visible);
        if stem == canonical {
            fingerprint(&entry.path())?;
            result.push(entry.path());
        }
    }
    result.sort();
    Ok(result)
}

/// 启动时调用；任何冲突保留整批材料并返回错误，调用方据此阻止后续写入。
pub(crate) fn recover(data: &Path) -> Result<usize, String> {
    recovery::recover(data)
}

/// 返回无链接目录或文件的卷与文件编号，供需要绑定原根的会话使用。
pub(crate) fn root_identity(path: &Path) -> Result<String, String> {
    paths::identity(path)
}

/// 同卷发布文件且拒绝覆盖已存在目标，库提交沿用相同的外部换件保护。
pub(crate) fn move_new(source: &Path, target: &Path) -> Result<(), String> {
    paths::move_new(source, target)
}

pub(crate) fn committed(directory: &Path) -> Result<bool, String> {
    Journal::load(directory)?.committed()
}

pub(crate) fn warning(data: &Path, message: &str) {
    crate::logs::append(
        data.to_path_buf(),
        unix_now(),
        "warn",
        "resource-transaction",
        "库已提交，后置收尾需核对",
        Some(message),
    );
}

/// 在库暂存已同步、尚未移动旧库时落定精确提交收据。
pub(crate) fn prepare_library(directory: &Path, temp: &Path, target: &Path) -> Result<(), String> {
    let journal = Journal::load(directory)?;
    journal.validate_roots()?;
    if target.file_name().and_then(|s| s.to_str()) != Some("library.json")
        || target.parent().and_then(|p| p.canonicalize().ok()).as_ref()
            != Some(&journal.plan.data_root)
    {
        return Err("库提交目标与资源事务数据根不符".into());
    }
    if temp.file_name().and_then(|s| s.to_str()) != Some("library.json.part")
        || temp.parent().and_then(|p| p.canonicalize().ok()).as_ref()
            != Some(&journal.plan.data_root)
    {
        return Err("库暂存不属于资源事务数据根".into());
    }
    let receipt = LibraryReceipt {
        target: journal.plan.data_root.join("library.json"),
        temp: journal.plan.data_root.join("library.json.part"),
        before: fingerprint(target)?,
        backup_before: fingerprint(&target.with_extension("json.bak"))?,
        after: fingerprint(temp)?.ok_or("库暂存缺失")?,
    };
    write_record(&directory.join("library.json"), &receipt)?;
    checkpoint("library-prepared")
}

pub(crate) fn finish(directory: &Path) -> Result<(), String> {
    checkpoint("before-commit-marker")?;
    let journal = Journal::load(directory)?;
    let marker = directory.join("committed.json");
    if !marker.exists() {
        write_record(
            &marker,
            &Finished {
                id: journal.plan.id,
            },
        )?;
    }
    checkpoint("committed")
}

#[cfg(test)]
pub(crate) fn checkpoint(name: &str) -> Result<(), String> {
    if std::env::var("APMM_RESOURCE_HARD_EXIT").ok().as_deref() == Some(name) {
        std::process::exit(91);
    }
    TEST_FAILURE.with(|f| {
        if f.borrow().as_deref() == Some(name) {
            Err(format!("模拟中断：{name}"))
        } else {
            Ok(())
        }
    })
}
#[cfg(not(test))]
pub(crate) fn checkpoint(_name: &str) -> Result<(), String> {
    Ok(())
}
#[cfg(test)]
thread_local! { static TEST_FAILURE:std::cell::RefCell<Option<String>>=const { std::cell::RefCell::new(None) }; }
