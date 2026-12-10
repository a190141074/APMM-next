//! 公共资源身份、专业关联和独立资料更新入口。
//! Modified by OpenAI - 2026-12-10。宿主统一提供只读资料，用户状态仍归 Library。
pub(crate) mod catalog;
pub(crate) mod commands;
pub(crate) mod install;
mod remote;
mod state;
pub(crate) mod types;
pub(crate) use state::{current, pin_current, pin_revision, CatalogPin};

/// 交给受控插件的只读投影；不包含用户库、任意文件路径或写入权限。
pub(crate) fn plugin_projection() -> serde_json::Value {
    let snapshot = current();
    let resources = snapshot.data.resources.iter().map(|row| {
        serde_json::json!({
            "key":row.key,"section":row.section,"canonical":row.canonical,
            "entityId":row.entity_id,"entityName":row.entity_name,"nameKnown":row.name_known,
            "category":row.category,"registeredCategory":row.registered_category,
            "aliases":row.aliases,"sectionLabel":row.section_label,"resourceLabel":row.resource_label,
            "applicationSlot":row.application_slot,"fullName":row.full_name,"groupKey":row.group_key,
            "variantKey":row.variant_key,"variantLabel":row.variant_label,"variantOrder":row.variant_order,
        })
    }).collect::<Vec<_>>();
    serde_json::json!({
        "schemaVersion": 1,
        "catalogRevision": snapshot.revision,
        "sections": snapshot.data.sections,
        "resources": resources,
        "sources": snapshot.data.sources,
        "relations": snapshot.data.relations,
        "spriteRegions": snapshot.data.sprite_regions,
        "layouts": snapshot.data.layouts,
    })
}

pub(crate) fn require_current(revision: Option<&str>) -> Result<CatalogPin, String> {
    state::require_current(revision)
}

pub(crate) fn latest_revision() -> String {
    state::unpinned().revision.clone()
}

pub(crate) use state::{scope, snapshot_at};

/// 将当前任务的资料修订传入阻塞工作线程，避免在线更新改变正在执行的解释规则。
pub(crate) fn spawn_blocking<F, T>(job: F) -> tauri::async_runtime::JoinHandle<T>
where
    F: FnOnce() -> T + Send + 'static,
    T: Send + 'static,
{
    let snapshot = current();
    tauri::async_runtime::spawn_blocking(move || {
        let _pin = state::pin(snapshot);
        job()
    })
}
