//! 展示快照的派生缓存和版本事件；资源库仍是唯一可写状态，发布前核对库版本。
//! Modified by OpenAI - 2026-12-10。目录修订参与缓存身份，过期构建不发布。
use crate::dto::{ResourceAction, WorkspaceDelta, WorkspaceSnapshot};
use crate::file_verification::{library_token, write_cache};
use crate::management_types::ResourceSlot;
use crate::*;
use std::{collections::BTreeMap, sync::OnceLock};

#[derive(Serialize, Deserialize)]
struct Saved {
    schema: u32,
    key: String,
    snapshot: WorkspaceSnapshot,
}
fn path() -> PathBuf {
    data_dir().join("cache/workspace-snapshot-v1.json")
}
fn state() -> &'static Mutex<Option<Saved>> {
    static STATE: OnceLock<Mutex<Option<Saved>>> = OnceLock::new();
    STATE.get_or_init(|| {
        let saved = fs::read(path())
            .ok()
            .filter(|b| b.len() < 64 * 1024 * 1024)
            .and_then(|b| serde_json::from_slice::<Saved>(&b).ok())
            .filter(|s| s.schema == 1);
        Mutex::new(saved)
    })
}
fn key(lib: &Library) -> String {
    let mut hasher = Sha256::new();
    hasher.update(env!("CARGO_PKG_VERSION"));
    hasher.update(crate::resource_index::current().revision.as_bytes());
    hasher.update(data_dir().to_string_lossy().as_bytes());
    for dir in std::iter::once(data_dir().join("assets/maps")).chain(outimg_dirs(&lib.settings)) {
        hasher.update(dir.to_string_lossy().as_bytes());
        if let Ok(entries) = fs::read_dir(&dir) {
            let mut files = entries.flatten().map(|v| v.path()).collect::<Vec<_>>();
            files.sort();
            for p in files {
                hasher.update(p.to_string_lossy().as_bytes());
                if p.extension().is_some_and(|e| e == "json") {
                    if let Ok(bytes) = fs::read(&p) {
                        hasher.update(bytes);
                    }
                } else if let Ok(meta) = fs::metadata(&p) {
                    hasher.update(meta.len().to_le_bytes());
                    hasher.update(format!("{:?}", meta.modified().ok()));
                }
            }
        }
    }
    // 库提交只替换前缀，保留原图/映射的环境指纹，外部变化仍由正常读取和监听校验。
    format!("{}:{:x}", library_token(lib), hasher.finalize())
}

pub(crate) fn delta(old: &WorkspaceSnapshot, next: &WorkspaceSnapshot) -> WorkspaceDelta {
    let old_rows = old
        .resources
        .iter()
        .map(|r| (&r.key, r))
        .collect::<BTreeMap<_, _>>();
    let new_keys = next
        .resources
        .iter()
        .map(|r| &r.key)
        .collect::<HashSet<_>>();
    WorkspaceDelta {
        base_revision: old.revision,
        revision: next.revision,
        resources: next
            .resources
            .iter()
            .filter(|r| {
                old_rows.get(&r.key).is_none_or(|old| {
                    serde_json::to_value(old).ok() != serde_json::to_value(r).ok()
                })
            })
            .cloned()
            .collect(),
        removed_keys: old
            .resources
            .iter()
            .filter(|r| !new_keys.contains(&r.key))
            .map(|r| r.key.clone())
            .collect(),
        full_refresh: serde_json::to_value(&old.settings).ok()
            != serde_json::to_value(&next.settings).ok()
            || old.data_dir != next.data_dir
            || old.game_dir != next.game_dir
            || old.migrated != next.migrated
            || old.version != next.version
            || old.catalog.as_ref().map(|catalog| &catalog.revision)
                != next.catalog.as_ref().map(|catalog| &catalog.revision),
    }
}

/// 调用方持有库写入锁且事务已提交；这里只接续匹配基线，不等待快照构建锁。
pub(crate) fn applied(
    app: &tauri::AppHandle,
    before_token: &str,
    lib: &Library,
    items: &[ResourceAction],
) -> Option<WorkspaceDelta> {
    publish_change(app, before_token, lib, |snapshot| {
        crate::workspace_apply_delta::apply(snapshot, items)
    })
}

/// 候选归属和图片导入只刷新已提交的槽位。旧缓存缺少完整身份时由调用方补取快照。
pub(crate) fn changed_slots(
    app: &tauri::AppHandle,
    before_token: &str,
    lib: &Library,
    slots: &[&ResourceSlot],
) -> Option<WorkspaceDelta> {
    publish_change(app, before_token, lib, |snapshot| {
        classified_rows(snapshot, lib, slots, &vault_dir())
    })
}

fn classified_rows(
    snapshot: &mut WorkspaceSnapshot,
    lib: &Library,
    slots: &[&ResourceSlot],
    vault: &Path,
) -> Option<WorkspaceDelta> {
    let mut pending = HashMap::new();
    for slot in slots {
        pending.insert(
            (
                slot.hero_id.as_str(),
                slot.section_key.as_str(),
                slot.canonical.as_str(),
            ),
            slot.entry(lib)?,
        );
    }
    let mut updates = Vec::new();
    for (index, row) in snapshot.resources.iter().enumerate() {
        let id = (
            row.entity_id.as_str(),
            row.section.as_str(),
            row.canonical.as_str(),
        );
        if let Some(entry) = pending.remove(&id) {
            updates.push((index, entry));
            if pending.is_empty() {
                break;
            }
        }
    }
    if !pending.is_empty() {
        return None;
    }
    let base_revision = snapshot.revision;
    let resources = updates
        .into_iter()
        .map(|(index, entry)| {
            let row = &mut snapshot.resources[index];
            crate::workspace::set_mod_state(row, entry, vault);
            row.clone()
        })
        .collect();
    snapshot.revision = base_revision.saturating_add(1);
    Some(WorkspaceDelta {
        base_revision,
        revision: snapshot.revision,
        resources,
        removed_keys: vec![],
        full_refresh: false,
    })
}

fn publish_change(
    app: &tauri::AppHandle,
    before_token: &str,
    lib: &Library,
    edit: impl FnOnce(&mut WorkspaceSnapshot) -> Option<WorkspaceDelta>,
) -> Option<WorkspaceDelta> {
    let next_token = library_token(lib);
    let mut cache = state().lock().ok()?;
    let saved = cache.as_mut()?;
    let change = advance(saved, before_token, &next_token, edit)?;
    // 权威库已持久提交；此派生快照仅更新内存，重启时旧磁盘指纹会触发完整重建。
    drop(cache);
    if change.revision > change.base_revision {
        let _ = app.emit("workspace-updated", &change);
    }
    Some(change)
}

fn advance(
    saved: &mut Saved,
    before_token: &str,
    next_token: &str,
    edit: impl FnOnce(&mut WorkspaceSnapshot) -> Option<WorkspaceDelta>,
) -> Option<WorkspaceDelta> {
    let (token, environment) = saved.key.split_once(':')?;
    if token != before_token || saved.snapshot.version != env!("CARGO_PKG_VERSION") {
        return None;
    }
    if saved
        .snapshot
        .catalog
        .as_ref()
        .is_some_and(|catalog| catalog.revision != crate::resource_index::latest_revision())
    {
        return None;
    }
    let next_key = format!("{next_token}:{environment}");
    let change = edit(&mut saved.snapshot)?;
    saved.key = next_key;
    Some(change)
}

/// 构建只读取元数据和缓存，图片验证由独立后台阶段完成。
pub(crate) fn get(
    app: &tauri::AppHandle,
    mutation: &Mutex<()>,
    revalidate: bool,
) -> Result<WorkspaceSnapshot, String> {
    if !revalidate {
        let _catalog_pin = crate::resource_index::pin_current();
        let catalog_revision = crate::resource_index::current().revision.clone();
        let lib = {
            let _lock = mutation.lock().map_err(|_| "库写入锁不可用")?;
            load_library()
        };
        let cache_key = key(&lib);
        // 有效快照的只读返回不能等待后台重建锁，否则快速启动仍会被原图遍历拖住。
        if let Some(saved) = state()
            .lock()
            .map_err(|_| "展示缓存锁不可用")?
            .as_ref()
            .filter(|s| {
                s.key == cache_key && catalog_revision == crate::resource_index::latest_revision()
            })
        {
            return Ok(saved.snapshot.clone());
        }
    }
    static BUILD: OnceLock<Mutex<()>> = OnceLock::new();
    let _builder = BUILD
        .get_or_init(|| Mutex::new(()))
        .lock()
        .map_err(|_| "工作区构建锁不可用")?;
    for _ in 0..3 {
        let _catalog_pin = crate::resource_index::pin_current();
        let catalog_revision = crate::resource_index::current().revision.clone();
        let lib = {
            let _lock = mutation.lock().map_err(|_| "库写入锁不可用")?;
            load_library()
        };
        let token = library_token(&lib);
        let cache_key = key(&lib);
        if !revalidate {
            if let Some(saved) = state()
                .lock()
                .map_err(|_| "展示缓存锁不可用")?
                .as_ref()
                .filter(|s| {
                    s.key == cache_key
                        && catalog_revision == crate::resource_index::latest_revision()
                })
            {
                return Ok(saved.snapshot.clone());
            }
        }
        let mut next = crate::workspace::snapshot_from_library(&lib);
        let guard = mutation.lock().map_err(|_| "库写入锁不可用")?;
        if library_token(&load_library()) != token
            || catalog_revision != crate::resource_index::latest_revision()
        {
            continue;
        }
        let mut cache = state().lock().map_err(|_| "展示缓存锁不可用")?;
        let change = if let Some(saved) = cache.as_ref() {
            next.revision = saved.snapshot.revision;
            let mut event = delta(&saved.snapshot, &next);
            if event.resources.is_empty() && event.removed_keys.is_empty() && !event.full_refresh {
                None
            } else {
                next.revision = next.revision.saturating_add(1);
                event.revision = next.revision;
                Some(event)
            }
        } else {
            next.revision = 1;
            None
        };
        let saved = Saved {
            schema: 1,
            key: cache_key,
            snapshot: next.clone(),
        };
        drop(guard);
        if let Err(e) = write_cache(&path(), &saved) {
            write_log("warn", "workspace.cache", &e, None);
        }
        *cache = Some(saved);
        drop(cache);
        if let Some(event) = change {
            let _ = app.emit("workspace-updated", event);
        }
        return Ok(next);
    }
    Err("资源库正在变化，请稍后重试".into())
}

#[cfg(test)]
#[path = "../../test/rust/workspace_cache_tests.rs"]
mod tests;
