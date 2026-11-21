//! 工作台与网页共用的显示元数据；目录不保存应用状态，完整资源键保持不变。
use crate::{dto::ResourceRecord, *};
use std::sync::OnceLock;

pub const JSON: &str = include_str!("../../config/resources.json");

pub fn entries() -> &'static Vec<serde_json::Value> {
    static DATA: OnceLock<Vec<serde_json::Value>> = OnceLock::new();
    DATA.get_or_init(|| serde_json::from_str(JSON).expect("内置资源目录必须通过构建校验"))
}

pub fn record(lib: &Library, section: &str, canonical: &str, id: &str) -> ResourceRecord {
    static RECORDS: OnceLock<HashMap<String, ResourceRecord>> = OnceLock::new();
    let records = RECORDS.get_or_init(|| {
        serde_json::from_str::<Vec<ResourceRecord>>(JSON)
            .expect("内置工作台目录格式无效")
            .into_iter()
            .map(|r| (r.key.clone(), r))
            .collect()
    });
    let key = format!("{section}/{canonical}");
    let mut row = records.get(&key).cloned().unwrap_or_else(|| {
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
mod tests {
    use super::*;
    #[test]
    fn complete_catalog_preserves_names_variants_and_sections() {
        let rows: Vec<ResourceRecord> = serde_json::from_str(JSON).unwrap();
        assert_eq!(
            rows.iter()
                .map(|r| &r.section)
                .collect::<HashSet<_>>()
                .len(),
            section_defs().len()
        );
        assert_eq!(
            rows.iter().map(|r| &r.key).collect::<HashSet<_>>().len(),
            rows.len()
        );
        for (canonical, name) in [
            ("UT_Hero_Card_101", "帕露南"),
            ("UT_Hero_Card_102", "芬妮"),
            ("UT_Hero_Card_108", "米米"),
            ("UT_Relic_50029", "魔法秘典"),
            ("UT_Relic_50031", "智能手表"),
            ("UT_Relic_50040", "缓冲盾牌"),
        ] {
            assert_eq!(
                rows.iter()
                    .find(|r| r.canonical == canonical)
                    .unwrap()
                    .entity_name,
                name
            );
        }
        assert!(rows.iter().any(|r| r.canonical == "UT_Relic_50075_1"));
        assert!(rows.iter().any(|r| r.variant_key == "Max"));
        assert!(rows
            .iter()
            .filter(|r| r.section == "account_background")
            .all(|r| r.variant_key == "shared"));
    }

    #[test]
    fn expanded_catalog_patterns_are_rust_compatible() {
        let rows: Vec<ResourceRecord> = serde_json::from_str(JSON).unwrap();
        for section in section_defs() {
            let pattern = Regex::new(&section.regex).expect("部位正则必须支持 Rust regex");
            for row in rows.iter().filter(|row| row.section == section.key) {
                assert!(pattern.captures(&row.canonical).and_then(|captures| captures.get(1)).is_some(), "{}", row.canonical);
            }
        }
        assert_eq!(card_display_name("hand_card_alt_art", "UT_IAltArt_13020002_sfw").as_deref(), Some("巧克力蛋糕"));
        assert_eq!(monster_display_name(&Library::default(), "1072"), "玩具恐龙");
    }

    #[test]
    fn expanded_package_labels_keep_storage_identity() {
        let rows: Vec<ResourceRecord> = serde_json::from_str(JSON).unwrap();
        for category in ["dice", "items", "cosmetics"] {
            let row = rows.iter().find(|row| row.category == category && row.name_known).unwrap();
            let value = serde_json::json!({ "category": category_of(&row.section), "entityId": row.entity_id,
                "sectionKey": row.section, "canonical": row.canonical, "hash": "a".repeat(64),
                "ext": ".png", "sourceName": "旧候选", "storageName": "旧文件.png", "wasEnabled": true });
            let meta: crate::packages::PackageFileMeta = serde_json::from_value(value.clone()).unwrap();
            let localized = crate::packages::localize_package_meta(&Library::default(), meta);
            assert_eq!(localized.entity_name, row.entity_name);
            assert_eq!(localized.category, value["category"].as_str().unwrap());
            assert_eq!(localized.canonical, row.canonical);
            assert_eq!(localized.storage_name.as_deref(), Some("旧文件.png"));
            assert_eq!(localized.category_name, crate::packages::logical_category_label(category).0);
        }
    }

    #[test]
    fn expanded_catalog_keeps_old_candidate_paths_and_storage() {
        let mut lib = Library::default();
        let hash = "a".repeat(64);
        for (id, section, canonical) in [
            ("101", "account_background", "UT_AccountBackground_101_01"),
            ("101", "land", "UT_Land_101"),
            ("1061", "card2", "UT_Hero_Card2_1061"),
        ] {
            let old_path = format!("heroes/{id}/{section}/旧候选.png");
            let entry = get_resource(&mut lib, "heroes", id, section, canonical);
            entry.active_hash = Some(hash.clone());
            entry.files.push(FileEntry { hash: hash.clone(), ext: ".png".into(), source_name: "旧候选".into(), rel_path: old_path.clone(), ..Default::default() });
            let stored = lib_map(&lib, &category_of(section)).get(id).unwrap().sections.get(section).unwrap().resources.get(canonical).unwrap();
            assert_eq!(stored.files[0].rel_path, old_path);
        }
        let before = serde_json::to_value(&lib).unwrap();
        let snapshot = crate::workspace::snapshot_from_library(&lib);
        for canonical in ["UT_AccountBackground_101_01", "UT_Land_101", "UT_Hero_Card2_1061"] {
            let row = snapshot.resources.iter().find(|row| row.canonical == canonical).unwrap();
            assert_eq!(row.files.len(), 1);
            assert_eq!(row.files[0].hash, hash);
            assert_eq!(row.active_hash.as_deref(), Some(hash.as_str()));
            assert!(row.files[0].path.contains("heroes"));
            assert!(row.files[0].path.ends_with("旧候选.png"));
        }
        assert_eq!(serde_json::to_value(&lib).unwrap(), before);
    }
}
