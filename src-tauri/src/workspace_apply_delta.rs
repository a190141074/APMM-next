//! 已提交应用的展示增量；不扫描目录、不验证文件，也不修改权威资源库。
use crate::dto::{ResourceAction, WorkspaceDelta, WorkspaceSnapshot};
use std::collections::BTreeMap;

/// 先核对整批资源身份，再更新展示；缺失任一槽位都交还完整快照处理。
pub(crate) fn apply(
    snapshot: &mut WorkspaceSnapshot,
    items: &[ResourceAction],
) -> Option<WorkspaceDelta> {
    let targets = items
        .iter()
        .map(|item| (format!("{}/{}", item.section, item.canonical), item))
        .collect::<BTreeMap<_, _>>();
    if targets.is_empty() {
        return None;
    }
    let rows = snapshot
        .resources
        .iter()
        .enumerate()
        .filter_map(|(index, row)| targets.get(&row.key).map(|item| (index, *item)))
        .collect::<Vec<_>>();
    if rows.len() != targets.len()
        || rows.iter().any(|(index, item)| {
            let row = &snapshot.resources[*index];
            row.entity_id != item.entity_id
                || row.section != item.section
                || row.canonical != item.canonical
        })
    {
        return None;
    }
    let base_revision = snapshot.revision;
    let mut resources = Vec::new();
    for (index, item) in rows {
        let row = &mut snapshot.resources[index];
        if row.active_hash != item.hash || row.disabled {
            row.active_hash = item.hash.clone();
            row.disabled = false;
            resources.push(row.clone());
        }
    }
    if !resources.is_empty() {
        snapshot.revision = snapshot.revision.saturating_add(1);
    }
    Some(WorkspaceDelta {
        base_revision,
        revision: snapshot.revision,
        resources,
        removed_keys: Vec::new(),
        full_refresh: false,
    })
}

#[cfg(test)]
#[path = "../../test/rust/workspace_apply_delta_tests.rs"]
mod tests;
