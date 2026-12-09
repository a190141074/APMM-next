//! 内部事务收据只接续已确认的库版本；通知仍逐文件重读，不按时间忽略外部修改。
//! 修改日期：2026-12-09。环形队列有界，版本断链或路径无法证明时回到完整核对。
use super::*;
use crate::directory_files::image_name;
use std::{
    collections::{BTreeMap, VecDeque},
    sync::OnceLock,
};

#[derive(Clone)]
pub(super) struct Receipt {
    pub before: String,
    pub after: String,
}
fn queue() -> &'static Mutex<VecDeque<Receipt>> {
    static QUEUE: OnceLock<Mutex<VecDeque<Receipt>>> = OnceLock::new();
    QUEUE.get_or_init(|| Mutex::new(VecDeque::new()))
}
#[cfg(test)]
#[path = "../../../test/rust/directory_committed_tests.rs"]
mod tests;
pub(crate) fn record(before: &str, after: &str) {
    if before == after {
        return;
    }
    if let Ok(mut receipts) = queue().lock() {
        if receipts.len() == 128 {
            receipts.pop_front();
        }
        receipts.push_back(Receipt {
            before: before.into(),
            after: after.into(),
        });
    }
}
pub(super) fn continues(before: &str, after: &str) -> bool {
    if before == after {
        return true;
    }
    let Ok(receipts) = queue().lock() else {
        return false;
    };
    let mut token = before;
    for receipt in receipts.iter() {
        if receipt.before == token {
            token = &receipt.after;
            if token == after {
                return true;
            }
        }
    }
    false
}

/// 已知普通游戏槽位仅重算受影响槽位；新候选、人工归属及 Vault 变化保留完整路径。
pub(crate) fn synchronize_game_delta(
    lib: &mut Library,
    game: &Path,
    observation: &crate::directory_observation::Observation,
) -> Option<crate::directory_sync::SyncResult> {
    use crate::management_types::{ExternalBinding, ResourceSlot};
    if observation.full {
        return None;
    }
    if observation.changed.is_empty() {
        return Some(Default::default());
    }
    let root = observation.roots.get(game)?;
    let files = &root.files;
    let mut slots = BTreeMap::new();
    for path in &observation.changed {
        if path.parent() != Some(game) {
            return None;
        }
        let relative = scan_relative_key(game, path);
        let parsed = parse_filename(&image_name(path)?.0)?;
        let slot = ResourceSlot::from_parsed(&parsed);
        if slot.section_key == "temporary" {
            return None;
        }
        if lib
            .external_bindings
            .get(&relative)
            .is_some_and(|binding| binding.slot != slot)
        {
            return None;
        }
        slots.insert(slot.canonical.clone(), slot);
    }
    let mut changes = Vec::new();
    for slot in slots.values() {
        let resource = slot.entry(lib)?;
        let mut found = Vec::new();
        for path in root.slot_files(&slot.canonical) {
            let Some((name, disabled)) = image_name(path) else {
                continue;
            };
            let Some(parsed) = parse_filename(&name) else {
                continue;
            };
            if parsed.canonical != slot.canonical {
                continue;
            }
            let value = files.get(path)?.as_ref().ok()?;
            if !resource.files.iter().any(|f| f.hash == value.hash) {
                return None;
            }
            let relative = scan_relative_key(game, path);
            if lib
                .external_bindings
                .get(&relative)
                .is_some_and(|binding| binding.slot != *slot)
            {
                return None;
            }
            found.push((relative, value.hash.clone(), disabled));
        }
        changes.push((slot.clone(), found));
    }
    let mut changed = false;
    for (slot, found) in changes {
        let wanted = match found.as_slice() {
            [(_, hash, disabled)] => (Some(hash.clone()), *disabled),
            _ => (None, false),
        };
        let resource = get_resource(
            lib,
            &slot.category,
            &slot.hero_id,
            &slot.section_key,
            &slot.canonical,
        );
        changed |= resource.active_hash != wanted.0
            || resource.disabled != wanted.1
            || resource.external_present;
        resource.active_hash = wanted.0;
        resource.disabled = wanted.1;
        resource.external_present = false;
        for (relative, hash, _) in found {
            let same = lib
                .external_bindings
                .get(&relative)
                .is_some_and(|binding| binding.hash == hash && binding.slot == slot);
            if !same {
                changed = true;
                lib.external_bindings.insert(
                    relative,
                    ExternalBinding {
                        hash,
                        slot: slot.clone(),
                    },
                );
            }
        }
    }
    Some(crate::directory_sync::SyncResult {
        changed,
        errors: vec![],
    })
}
