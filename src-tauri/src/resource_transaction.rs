//! 成组资源应用持久事务，库发布通过线程内收据绑定到当前批次。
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
    let journal = crate::resource_journal::Journal::begin(data, modimg, items)?;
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
mod tests {
    use super::*;
    fn fixture_root()->PathBuf {
        let root=PathBuf::from("B:/APMM-next-work/reference-lessons-20261122/resource-journal/fixtures").join(format!("wrapper-{}",uuid::Uuid::new_v4()));
        ensure_dir(&root).unwrap();root
    }
    #[test]
    fn interrupted_commit_keeps_durable_recovery_intent() {
        let root = fixture_root();
        let game = root.join("modimg");
        let data = root.join("data");
        ensure_dir(&game).unwrap();
        fs::write(game.join("cursor_up.png"), b"old").unwrap();
        let source = root.join("new.png");
        fs::write(&source, b"new").unwrap();
        let result = std::panic::catch_unwind(|| {
            apply_at(&data, &game, &[("cursor_up".into(), Some(source))], || {
                panic!("hard interruption")
            })
        });
        assert!(result.is_err());
        let journal_root = data.join("resource-transactions");
        assert!(journal_root.is_dir(), "中断后必须留下持久恢复意图");
        assert_eq!(crate::resource_journal::recover(&data).unwrap(), 1);
        assert_eq!(fs::read(game.join("cursor_up.png")).unwrap(), b"old");
    }
    #[test]
    fn group_rolls_back_when_second_file_or_library_commit_fails() {
        let root = fixture_root();
        let game = root.join("modimg");
        let data = root.join("data");
        ensure_dir(&game).unwrap();
        fs::write(game.join("cursor_up.png"), b"original-up").unwrap();
        fs::write(game.join("cursor_down.png.disabled"), b"original-down").unwrap();
        let source = root.join("new.png");
        fs::write(&source, b"replacement").unwrap();
        let bad = vec![
            ("cursor_up".into(), Some(source.clone())),
            ("cursor_down".into(), Some(root.join("missing"))),
        ];
        assert!(apply_at(&data, &game, &bad, || Ok(())).is_err());
        assert_eq!(
            fs::read(game.join("cursor_up.png")).unwrap(),
            b"original-up"
        );
        let items = vec![
            ("cursor_up".into(), Some(source)),
            ("cursor_down".into(), None),
        ];
        assert!(apply_at(&data, &game, &items, || Err("模拟库写入失败".into())).is_err());
        assert_eq!(
            fs::read(game.join("cursor_down.png.disabled")).unwrap(),
            b"original-down"
        );
    }
}
