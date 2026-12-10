//! 不可变目录快照及同步操作的版本固定，公开资料不写入用户资源库。
//! Modified by OpenAI - 2026-12-10。版本指针切换后，既有操作继续持有原快照。
use super::{catalog::CatalogSnapshot, install, types::CurrentPointer};
use std::io::Read;
use std::{
    cell::RefCell,
    collections::HashMap,
    marker::PhantomData,
    path::{Path, PathBuf},
    rc::Rc,
    sync::{Arc, Mutex, OnceLock},
};

struct Saved {
    pointer: String,
    snapshot: Arc<CatalogSnapshot>,
    message: Option<String>,
}
fn cache() -> &'static Mutex<HashMap<PathBuf, Saved>> {
    static CACHE: OnceLock<Mutex<HashMap<PathBuf, Saved>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}
thread_local! {
    static PINNED: RefCell<Option<Arc<CatalogSnapshot>>> = const { RefCell::new(None) };
}
tokio::task_local! {
    static TASK_SNAPSHOT: Arc<CatalogSnapshot>;
}

/// 同步工作期间持有一个快照；不能跨 await 或转移到其他线程。
pub struct CatalogPin {
    previous: Option<Arc<CatalogSnapshot>>,
    _local: PhantomData<Rc<()>>,
}
impl Drop for CatalogPin {
    fn drop(&mut self) {
        PINNED.with(|value| *value.borrow_mut() = self.previous.take());
    }
}
pub(crate) fn root() -> PathBuf {
    crate::data_dir().join("resource-index")
}

fn pointer_file(root: &Path, name: &str) -> Result<String, String> {
    install::plain_path(root, &root.join(name))?;
    match std::fs::File::open(root.join(name)) {
        Ok(file) => {
            let mut raw = Vec::new();
            file.take(1025)
                .read_to_end(&mut raw)
                .map_err(|error| error.to_string())?;
            if raw.len() > 1024 {
                return Err("资源索引指针过大".into());
            }
            let pointer: CurrentPointer =
                serde_json::from_slice(&raw).map_err(|_| "资源索引指针损坏")?;
            if !install::valid_install_id(&pointer.id) {
                return Err("资源索引安装标识无效".into());
            }
            Ok(pointer.id)
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(String::new()),
        Err(error) => Err(format!("读取资源索引指针失败：{error}")),
    }
}
fn pointer_at(root: &Path) -> Result<String, String> {
    pointer_file(root, "current.json")
}

/// 首次启动核对原指针；损坏时只读恢复上一份签名资料，不覆盖损坏现场。
pub(crate) fn initial_at(root: &Path, public: &[u8; 32]) -> (Arc<CatalogSnapshot>, Option<String>) {
    let loaded = pointer_at(root).and_then(|id| {
        if id.is_empty() {
            return Ok(Arc::new(super::catalog::seed()));
        }
        install::read_version(root, &id, public).map(|verified| verified.snapshot)
    });
    match loaded {
        Ok(snapshot) => (snapshot, None),
        Err(message) => {
            let previous = pointer_file(root, "previous.json")
                .ok()
                .filter(|id| !id.is_empty())
                .and_then(|id| {
                    install::read_version(root, &id, public)
                        .ok()
                        .map(|value| value.snapshot)
                });
            (
                previous.unwrap_or_else(|| Arc::new(super::catalog::seed())),
                Some(message),
            )
        }
    }
}

pub(crate) fn unpinned() -> Arc<CatalogSnapshot> {
    let root = root();
    let observed = pointer_at(&root);
    let token = observed
        .as_ref()
        .cloned()
        .unwrap_or_else(|message| format!("invalid:{message}"));
    let mut cache = cache().lock().unwrap_or_else(|error| error.into_inner());
    if let Some(saved) = cache.get(&root).filter(|saved| saved.pointer == token) {
        return saved.snapshot.clone();
    }
    let loaded = observed.and_then(|id| {
        if id.is_empty() {
            return Ok(Arc::new(super::catalog::seed()));
        }
        install::read_version(&root, &id, &install::trusted_public_key()?)
            .map(|verified| verified.snapshot)
    });
    let (snapshot, message) = match loaded {
        Ok(snapshot) => (snapshot, None),
        Err(message) => {
            // 已加载快照优先；重启时回读经过完整校验的 previous，仍不改写损坏现场。
            let snapshot = cache
                .get(&root)
                .filter(|saved| saved.snapshot.sequence > 0)
                .map(|saved| saved.snapshot.clone())
                .or_else(|| {
                    install::trusted_public_key()
                        .ok()
                        .map(|public| initial_at(&root, &public).0)
                })
                .unwrap_or_else(|| Arc::new(super::catalog::seed()));
            (snapshot, Some(message))
        }
    };
    cache.insert(
        root,
        Saved {
            pointer: token,
            snapshot: snapshot.clone(),
            message,
        },
    );
    snapshot
}

pub fn current() -> Arc<CatalogSnapshot> {
    PINNED
        .with(|value| value.borrow().clone())
        .or_else(|| TASK_SNAPSHOT.try_with(Arc::clone).ok())
        .unwrap_or_else(unpinned)
}

pub(crate) async fn scope<F: std::future::Future>(
    snapshot: Arc<CatalogSnapshot>,
    future: F,
) -> F::Output {
    TASK_SNAPSHOT.scope(snapshot, future).await
}

pub(crate) fn snapshot_at(revision: &str) -> Result<Arc<CatalogSnapshot>, String> {
    let _pin = pin_revision(revision)?;
    Ok(current())
}
pub(crate) fn message() -> Option<String> {
    let _ = unpinned();
    cache()
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .get(&root())
        .and_then(|saved| saved.message.clone())
}
pub(crate) fn publish(id: &str, snapshot: Arc<CatalogSnapshot>) {
    cache()
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .insert(
            root(),
            Saved {
                pointer: id.into(),
                snapshot,
                message: None,
            },
        );
}
pub(crate) fn pin(snapshot: Arc<CatalogSnapshot>) -> CatalogPin {
    let previous = PINNED.with(|value| value.replace(Some(snapshot)));
    CatalogPin {
        previous,
        _local: PhantomData,
    }
}
pub fn pin_current() -> CatalogPin {
    pin(current())
}

/// 持久导入会话可重新取得其旧资料；历史资料缺失时明确要求重新分析。
pub fn pin_revision(revision: &str) -> Result<CatalogPin, String> {
    let current = current();
    if revision == current.revision {
        return Ok(pin(current));
    }
    if revision == super::catalog::seed().revision {
        return Ok(pin(Arc::new(super::catalog::seed())));
    }
    let root = root();
    let public = install::trusted_public_key()?;
    let directories =
        std::fs::read_dir(root.join("versions")).map_err(|_| "原索引修订不可用，请重新识别")?;
    for entry in directories.flatten() {
        let id = entry.file_name().to_string_lossy().into_owned();
        if !install::valid_install_id(&id) {
            continue;
        }
        if install::historical_manifest(&root, &id, &public)
            .map(|manifest| manifest.revision != revision)
            .unwrap_or(true)
        {
            continue;
        }
        if let Ok(verified) = install::read_version(&root, &id, &public) {
            if verified.snapshot.revision == revision {
                return Ok(pin(verified.snapshot));
            }
        }
    }
    Err("原索引修订不可用，请重新识别".into())
}

pub(crate) fn require_current(revision: Option<&str>) -> Result<CatalogPin, String> {
    let snapshot = unpinned();
    if revision.is_some_and(|value| value != snapshot.revision) {
        return Err("资源索引已更新，请重新识别并确认归属".into());
    }
    Ok(pin(snapshot))
}

#[cfg(test)]
pub(crate) fn reset_at(root: &Path) {
    cache().lock().unwrap().remove(root);
}
