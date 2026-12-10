//! 公共目录查询适配；所有名称、部位与预览映射读取当前不可变资料快照。
//! Modified by OpenAI - 2026-12-10。
use crate::Library;
use serde::{Deserialize, Serialize};
use ts_rs::TS;

pub(crate) fn card_display_name(section: &str, canonical: &str) -> Option<String> {
    let id = match section {
        "hand_card" => canonical.strip_prefix("UT_HandCard_"),
        "event_card" => canonical.strip_prefix("UT_Event_"),
        "map_event" => canonical.strip_prefix("UT_MapEvent_"),
        "hand_card_alt_art" => canonical.strip_prefix("UT_IAltArt_"),
        "hand_card_alt_art_icon" => canonical.strip_prefix("UT_Item_AltArt_"),
        "hand_card_alt_art_front" => canonical.strip_prefix("UT_AltArt_CardFront_"),
        _ => None,
    }?;
    crate::resource_index::current()
        .data
        .card_names
        .get(section)
        .and_then(|names| {
            names
                .get(id)
                .or_else(|| names.get(id.split('_').next().unwrap_or(id)))
        })
        .cloned()
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub(crate) struct HeroMeta {
    #[serde(default)]
    pub(crate) cn: String,
    #[serde(default)]
    pub(crate) en: String,
    #[serde(default, rename = "titleCn")]
    pub(crate) title_cn: String,
}

fn hero_meta(id: &str) -> Option<HeroMeta> {
    crate::resource_index::current()
        .data
        .heroes
        .get(id)
        .cloned()
}

/// 显示名优先级为用户自定义、当前资料中文名、角色 ID。
pub(crate) fn display_name_of(lib: &Library, id: &str) -> String {
    if let Some(v) = lib
        .settings
        .display_names
        .get(id)
        .filter(|v| !v.trim().is_empty())
    {
        return v.clone();
    }
    hero_meta(id)
        .filter(|m| !m.cn.is_empty())
        .map(|m| m.cn)
        .unwrap_or_else(|| id.to_string())
}

pub(crate) fn hero_title_of(id: &str) -> Option<String> {
    hero_meta(id)
        .filter(|m| !m.title_cn.is_empty())
        .map(|m| m.title_cn)
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub(crate) struct MonsterMeta {
    #[serde(default)]
    pub(crate) cn: String,
    #[serde(default)]
    pub(crate) en: String,
    #[serde(default, rename = "titleCn")]
    pub(crate) title_cn: String,
}

fn monster_meta(id: &str) -> Option<MonsterMeta> {
    crate::resource_index::current()
        .data
        .monsters
        .get(id)
        .cloned()
}

/// 怪物名称保持用户自定义优先，资料更新不会改写用户库。
pub(crate) fn monster_display_name(lib: &Library, id: &str) -> String {
    if let Some(v) = lib
        .settings
        .display_names
        .get(id)
        .filter(|v| !v.trim().is_empty())
    {
        return v.clone();
    }
    monster_meta(id)
        .filter(|m| !m.cn.is_empty())
        .map(|m| m.cn)
        .unwrap_or_else(|| id.to_string())
}

#[allow(dead_code)]
fn monster_title_of(id: &str) -> Option<String> {
    monster_meta(id)
        .filter(|m| !m.title_cn.is_empty())
        .map(|m| m.title_cn)
}

/// 当前资料中的怪物编号稳定排序，不缓存为第二份权威目录。
pub(crate) fn builtin_monster_ids() -> Vec<String> {
    let mut ids: Vec<_> = crate::resource_index::current()
        .data
        .monsters
        .keys()
        .cloned()
        .collect();
    ids.sort();
    ids
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub struct SectionDef {
    pub(crate) key: String,
    pub(crate) label: String,
    pub(crate) group: String,
    #[serde(default = "default_category")]
    pub(crate) category: String,
    pub(crate) asset_dir: String,
    pub(crate) regex: String,
    #[serde(default)]
    pub(crate) strip_index: bool,
    #[serde(default)]
    pub(crate) strip_skin: bool,
}
fn default_category() -> String {
    "heroes".into()
}

pub(crate) fn section_defs() -> Vec<SectionDef> {
    crate::resource_index::current().data.sections.clone()
}

/// 默认角色由已登记的实际角色槽位枚举，避免资料新增角色仍被固定范围遗漏。
pub(crate) fn builtin_hero_ids() -> Vec<String> {
    let snapshot = crate::resource_index::current();
    let mut ids: Vec<_> = snapshot
        .data
        .resources
        .iter()
        .filter(|row| {
            snapshot
                .data
                .sections
                .iter()
                .any(|s| s.key == row.section && s.category == "heroes")
                && !matches!(
                    row.section.as_str(),
                    "land" | "platform" | "account_background"
                )
                && row.entity_id.parse::<u32>().is_ok_and(|id| id <= 999)
        })
        .map(|row| row.entity_id.clone())
        .collect();
    ids.sort();
    ids.dedup();
    ids
}

pub(crate) fn category_of(section_key: &str) -> String {
    section_defs()
        .into_iter()
        .find(|s| s.key == section_key)
        .map(|s| s.category)
        .unwrap_or_else(default_category)
}

pub(crate) fn sections_for_category(cat: &str) -> Vec<SectionDef> {
    section_defs()
        .into_iter()
        .filter(|s| s.category == cat)
        .collect()
}

/// 无原图时仍列出当前目录已登记的全部完整槽位。
pub(crate) fn manifest_section_entries(section_key: &str) -> Vec<(String, String)> {
    crate::resource_index::current()
        .data
        .resources
        .iter()
        .filter(|e| e.section == section_key)
        .map(|e| (e.entity_id.clone(), e.canonical.clone()))
        .collect()
}

pub(crate) fn manifest_canonicals(hero_id: &str, section_key: &str) -> Vec<String> {
    let _catalog_pin = crate::resource_index::pin_current();
    crate::resource_index::current()
        .data
        .resources
        .iter()
        .filter(|e| {
            e.entity_id == hero_id
                && e.section == section_key
                && crate::canonicalize_for_section(&e.canonical, section_key, false).as_deref()
                    == Some(e.canonical.as_str())
        })
        .map(|e| e.canonical.clone())
        .collect()
}

pub(crate) fn manifest_preview_file(
    hero_id: &str,
    section_key: &str,
    canonical: &str,
) -> Option<String> {
    crate::resource_index::current().preview_file(hero_id, section_key, canonical)
}
