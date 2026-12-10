//! 工作台与网页共用的显示元数据；目录不保存应用状态，完整资源键保持不变。
//! Modified by OpenAI - 2026-12-10。目录读取当前资料，用户自定义名称继续优先。
use crate::{dto::ResourceRecord, *};

#[cfg(test)]
pub const JSON: &str = include_str!("../../config/resources.json");

pub fn entries() -> Vec<serde_json::Value> {
    crate::resource_index::current().entries()
}

pub fn record(lib: &Library, section: &str, canonical: &str, id: &str) -> ResourceRecord {
    let snapshot = crate::resource_index::current();
    let key = format!("{section}/{canonical}");
    let mut row = snapshot.resource(&key).cloned().unwrap_or_else(|| {
        let category = crate::resource_rules::view_category(section);
        let name = match category.as_str() {
            "heroes" | "lands" => display_name_of(lib, id),
            "monsters" => monster_display_name(lib, id),
            "cards" => card_display_name(section, canonical).unwrap_or_else(|| id.into()),
            "cursors" => "默认鼠标".into(),
            _ => id.into(),
        };
        let label = section_defs()
            .iter()
            .find(|s| s.key == section)
            .map(|s| s.label.clone())
            .unwrap_or_else(|| section.into());
        let shared = matches!(section, "account_background" | "item_icons");
        ResourceRecord {
            key: key.clone(),
            category: category.clone(),
            registered_category: Some(category_of(section)),
            entity_id: id.into(),
            name_known: name != id,
            entity_name: if name == id {
                format!("未收录名称 · {id}")
            } else {
                name
            },
            section: section.into(),
            section_label: label.clone(),
            resource_label: label,
            canonical: canonical.into(),
            full_name: canonical.into(),
            application_slot: canonical.into(),
            group_key: match category.as_str() {
                "lands" => format!("land:{id}"),
                "cursors" => "cursor".into(),
                _ => key,
            },
            variant_key: if shared {
                "shared".into()
            } else {
                template_variant(canonical)
            },
            variant_label: if shared {
                "公共资源".into()
            } else {
                variant_label(canonical)
            },
            variant_order: if shared {
                1000
            } else {
                variant_order(canonical)
            },
            original_status: "not-extracted".into(),
            ..Default::default()
        }
    });
    if let Some(name) = lib
        .settings
        .display_names
        .get(id)
        .filter(|n| !n.trim().is_empty())
    {
        row.aliases.push(row.entity_name.clone());
        row.entity_name = name.clone();
        row.name_known = true;
    }
    row
}

#[cfg(test)]
#[path = "../../test/rust/workspace_catalog/tests.rs"]
mod tests;
