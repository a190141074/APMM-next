//! 独立资料的状态、检查、任务提交和只读关联查询。
//! Modified by OpenAI - 2026-12-10。后台校验成功并提交指针后才发布新的公共修订。
use super::{
    install, remote, state,
    types::{CheckReceipt, ResourceIndexQueryResult, ResourceIndexStatus, ResourceIndexUpdate},
};
use serde_json::{json, Value};
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
};
use tauri::{Emitter, Manager};

fn check_receipt() -> CheckReceipt {
    std::fs::read(state::root().join("check.json"))
        .ok()
        .filter(|raw| raw.len() <= 128 * 1024)
        .and_then(|raw| serde_json::from_slice(&raw).ok())
        .unwrap_or_default()
}
#[tauri::command]
pub fn resource_index_status() -> ResourceIndexStatus {
    let snapshot = state::unpinned();
    let receipt = check_receipt();
    let update = receipt
        .update
        .filter(|update| update.sequence > snapshot.sequence);
    ResourceIndexStatus {
        revision: snapshot.revision.clone(),
        sequence: snapshot.sequence,
        source: if snapshot.sequence == 0 {
            "内置种子"
        } else {
            "已验证资料包"
        }
        .into(),
        resource_count: snapshot.data.resources.len(),
        last_checked_at: (receipt.checked_at > 0).then_some(receipt.checked_at),
        available_revision: update.as_ref().map(|update| update.revision.clone()),
        message: state::message().or(receipt.message),
        update,
    }
}
#[tauri::command]
pub async fn resource_index_check_update() -> Result<ResourceIndexStatus, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let checked_at = crate::unix_now();
        let result = remote::check(&install::trusted_public_key()?);
        let receipt = match result {
            Ok(update) => CheckReceipt {
                checked_at,
                update: Some(update),
                message: None,
            },
            Err(message) => CheckReceipt {
                checked_at,
                update: None,
                message: Some(message),
            },
        };
        install::plain_path(&state::root(), &state::root().join("check.json"))?;
        crate::file_verification::write_cache(&state::root().join("check.json"), &receipt)?;
        Ok(resource_index_status())
    })
    .await
    .map_err(|error| format!("资源索引检查失败：{error}"))?
}
#[tauri::command]
pub fn resource_index_import(path: String, app: tauri::AppHandle) -> Result<String, String> {
    if path.trim().is_empty() {
        return Err("请选择资源索引 ZIP".into());
    }
    crate::task_dispatch::task_execute(
        "resource-index-update".into(),
        "更新资源索引库".into(),
        json!({"path":path}),
        app,
    )
}

/// 查找资源、来源和两端关系；查询本身不提取图片、不生成候选、不触发游戏写入。
#[tauri::command]
pub fn resource_index_query(
    reference: String,
    catalog_revision: Option<String>,
) -> Result<ResourceIndexQueryResult, String> {
    if reference.is_empty() || reference.len() > 512 {
        return Err("资源引用无效".into());
    }
    let _pin = state::require_current(catalog_revision.as_deref())?;
    let snapshot = super::current();
    query_snapshot(&snapshot, &reference)
}

/// 查询一次不可变资料中的直接关系及专业使用位置。
pub(crate) fn query_snapshot(
    snapshot: &super::catalog::CatalogSnapshot,
    reference: &str,
) -> Result<ResourceIndexQueryResult, String> {
    let resource = snapshot
        .data
        .resources
        .iter()
        .find(|row| row.key == reference || row.canonical == reference)
        .cloned();
    let key = resource
        .as_ref()
        .map(|row| row.key.as_str())
        .unwrap_or(reference);
    let relates =
        |row: &&Value| row["from"].as_str() == Some(key) || row["to"].as_str() == Some(key);
    let relations = snapshot
        .data
        .relations
        .iter()
        .filter(relates)
        .take(500)
        .cloned()
        .collect::<Vec<_>>();
    let linked = |id: &str| {
        id == key
            || relations
                .iter()
                .any(|row| row["from"].as_str() == Some(id) || row["to"].as_str() == Some(id))
    };
    let layouts: Vec<Value> = snapshot
        .data
        .layouts
        .iter()
        .filter(|row| {
            row["id"].as_str() == Some(key)
                || row["nodes"].as_array().is_some_and(|nodes| {
                    nodes.iter().any(|node| {
                        ["resourceKey", "sourceReference", "spriteRegionId"]
                            .iter()
                            .any(|field| node[*field].as_str().is_some_and(linked))
                    })
                })
        })
        .take(100)
        .cloned()
        .collect();
    let referenced_regions: Vec<&str> = layouts
        .iter()
        .flat_map(|layout| layout["nodes"].as_array().into_iter().flatten())
        .filter(|node| {
            ["resourceKey", "sourceReference", "spriteRegionId"]
                .iter()
                .any(|field| node[*field].as_str().is_some_and(linked))
        })
        .filter_map(|node| node["spriteRegionId"].as_str())
        .collect();
    let sprite_regions: Vec<Value> = snapshot
        .data
        .sprite_regions
        .iter()
        .filter(|row| {
            row["resourceKey"].as_str().is_some_and(linked)
                || row["atlasKey"].as_str() == Some(key)
                || row["id"]
                    .as_str()
                    .is_some_and(|id| id == key || referenced_regions.contains(&id))
        })
        .take(500)
        .cloned()
        .collect();
    let mut sources: Vec<Value> = snapshot
        .data
        .sources
        .iter()
        .filter(|row| {
            row["resourceKey"].as_str() == Some(key) || row["id"].as_str().is_some_and(linked)
        })
        .take(500)
        .cloned()
        .collect();
    for region in &sprite_regions {
        if let Some(source) = snapshot
            .data
            .sources
            .iter()
            .find(|row| row["id"] == region["atlasKey"])
        {
            if !sources.iter().any(|row| row["id"] == source["id"]) {
                sources.push(source.clone());
            }
        }
    }
    if resource.is_some() {
        if let Some(hash) = snapshot
            .entries()
            .iter()
            .find(|row| row["key"].as_str() == Some(key))
            .and_then(|row| row["sha256"].as_str().map(String::from))
        {
            sources.push(json!({"id":key,"resourceKey":key,"kind":"catalog-resource","snapshot":snapshot.revision,"sha256":hash}));
        }
    }
    Ok(ResourceIndexQueryResult {
        catalog_revision: snapshot.revision.clone(),
        resource,
        sources,
        relations,
        sprite_regions,
        layouts,
        artifact: None,
    })
}

#[cfg(test)]
#[path = "../../../test/rust/resource_index/query_tests.rs"]
mod tests;

pub(crate) async fn update_task(
    app: &tauri::AppHandle,
    task_id: &str,
    args: Value,
    cancel: Arc<AtomicBool>,
) -> Result<Value, String> {
    let app = app.clone();
    let task_id = task_id.to_string();
    tauri::async_runtime::spawn_blocking(move || {
        let remote = args
            .get("remote")
            .cloned()
            .map(serde_json::from_value::<ResourceIndexUpdate>)
            .transpose()
            .map_err(|_| "资源索引下载参数无效")?;
        let archive = if let Some(path) = args["path"].as_str() {
            PathBuf::from(path)
        } else {
            let update = remote.as_ref().ok_or("请选择资料包或先检查索引更新")?;
            remote::validate_update(update)?;
            crate::downloads::fetch(
                crate::downloads::Download {
                    identity: "resource-index",
                    urls: vec![update.url.clone()],
                    bytes: update.bytes,
                    sha256: &update.sha256,
                },
                &cancel,
                |done, total, speed| {
                    app.state::<crate::tasks::TaskManager>()
                        .download_progress(&app, done, total, speed)
                },
            )?
        };
        if cancel.load(Ordering::Acquire) {
            return Err("资源索引更新已取消".into());
        }
        let public = install::trusted_public_key()?;
        let verified = install::prepare_archive(&archive, &public)?;
        if let Some(remote) = &remote {
            if verified.manifest.revision != remote.revision
                || verified.manifest.sequence != remote.sequence
                || !crate::downloads::checked(&archive, remote.bytes, &remote.sha256)
            {
                return Err("资料包与已确认更新修订不一致".into());
            }
        }
        let state = app.state::<crate::AppState>();
        let _mutation = state.mutation.lock().map_err(|_| "资源库写入锁不可用")?;
        let previous = state::unpinned();
        crate::tasks::commit_phase(&app)?;
        let (id, snapshot, receipt) =
            install::activate_at(&state::root(), verified, &previous, &public, &cancel)?;
        state::publish(&id, snapshot);
        // 当前指针已提交；展示缓存按新的目录修订失效，事件不表示用户库被改写。
        let _ = app.emit(
            "workspace-changed",
            json!({"catalogRevision":state::unpinned().revision}),
        );
        app.state::<crate::tasks::TaskManager>()
            .invalidate_workspace_revision(&task_id);
        Ok(receipt)
    })
    .await
    .map_err(|error| format!("更新资源索引任务失败：{error}"))?
}
