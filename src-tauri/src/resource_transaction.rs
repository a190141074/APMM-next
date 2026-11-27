//! 成组资源应用持久事务，库发布通过线程内收据绑定到当前批次。
// 修改记录：2026-11-27，明确准备失败的材料状态和重试边界。
use crate::*;
use std::cell::RefCell;
static BATCH_LOCK: Mutex<()> = Mutex::new(());
thread_local! { static ACTIVE:RefCell<Option<PathBuf>>=const {RefCell::new(None)}; }
thread_local! { static PUBLISHED:std::cell::Cell<bool>=const {std::cell::Cell::new(false)}; }
struct ActiveGuard;
impl Drop for ActiveGuard {
    fn drop(&mut self) {
        ACTIVE.with(|active| *active.borrow_mut() = None);
        PUBLISHED.with(|published| published.set(false));
    }
}

/// 资源发布和调用方的库提交属于同一批次；失败优先恢复整批，冲突保留证据。
pub fn apply_batch(
    modimg: &Path,
    items: &[(String, Option<PathBuf>)],
    commit: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    if ACTIVE.with(|active| active.borrow().is_some()) {
        return Err("资源事务不能嵌套".into());
    }
    let _lock = BATCH_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    apply_at(&data_dir(), modimg, items, commit)
}

pub(crate) fn apply_at(
    data: &Path,
    modimg: &Path,
    items: &[(String, Option<PathBuf>)],
    commit: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    if ACTIVE.with(|active| active.borrow().is_some()) {
        return Err("资源事务不能嵌套".into());
    }
    let journal = crate::resource_journal::Journal::begin(data, modimg, items).map_err(|error| {
        let pending = data.join("resource-transactions/pending");
        let stage = modimg.join(".apmm-resource-transaction");
        if pending.exists() || stage.exists() {
            let boundary = if pending.join("plan.json").is_file() {
                "准备材料已保留，须先完成资源事务恢复并核对原根、身份和摘要；不能直接重试或使用回收收尾重试"
            } else {
                "准备材料缺少持久计划，须先核对中断现场；仅解除占用不能直接重试，也不能使用回收收尾重试"
            };
            format!("{error}；本次调用尚未进入游戏文件发布；{boundary}；材料：{}；{}", pending.display(), stage.display())
        } else {
            format!("{error}；本次调用尚未进入游戏文件发布；如为文件占用，请关闭占用后核对原路径、身份和摘要再重试")
        }
    })?;
    ACTIVE.with(|active| *active.borrow_mut() = Some(journal.directory().to_path_buf()));
    let _guard = ActiveGuard;
    let result = (|| {
        journal.publish()?;
        crate::resource_journal::checkpoint("before-commit")?;
        commit()?;
        crate::resource_journal::checkpoint("after-commit")?;
        crate::resource_journal::finish(journal.directory())
    })();
    let published = PUBLISHED.with(|published| published.get())
        || crate::resource_journal::committed(journal.directory()).unwrap_or(false);
    let recovery = crate::resource_journal::recover(data);
    if published {
        if let Err(error) = result {
            crate::resource_journal::warning(data, &error);
        }
        if let Err(error) = recovery {
            crate::resource_journal::warning(data, &format!("库已提交，资源收尾待恢复：{error}"));
        }
        return Ok(());
    }
    match (result, recovery) {
        (Ok(()), Ok(_)) => Ok(()),
        (Err(error), Ok(_)) => Err(error),
        (result, Err(recovery)) => Err(format!(
            "{}；恢复未完成：{recovery}；材料：{}",
            result.err().unwrap_or_else(|| "批次已发布".into()),
            journal.directory().display()
        )),
    }
}

/// storage 只能在库暂存 sync_all 成功后、移动旧库之前调用此入口。
pub(crate) fn prepare_library_publish(temp: &Path, target: &Path) -> Result<(), String> {
    ACTIVE.with(|active| {
        if let Some(directory) = active.borrow().as_ref() {
            crate::resource_journal::prepare_library(directory, temp, target)
        } else {
            Ok(())
        }
    })
}

pub(crate) fn has_active_batch() -> bool {
    ACTIVE.with(|active| active.borrow().is_some())
}

/// 库 rename 成功后补写标记；重启仍以事先记录的目标文件身份与摘要为准。
pub(crate) fn library_published() -> Result<(), String> {
    ACTIVE.with(|active| {
        if let Some(directory) = active.borrow().as_ref() {
            // 库索引 rename 已成功，后置记账错误不能让导入方删除刚刚入库的 Vault 载荷。
            PUBLISHED.with(|published| published.set(true));
            if let Err(error) = crate::resource_journal::finish(directory) {
                if let Some(data) = directory.parent().and_then(Path::parent) {
                    crate::resource_journal::warning(data, &error);
                }
            }
            Ok(())
        } else {
            Ok(())
        }
    })
}
#[cfg(test)]
#[path = "../../test/rust/resource_transaction/tests.rs"]
mod tests;
