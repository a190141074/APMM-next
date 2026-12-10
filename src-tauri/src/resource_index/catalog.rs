//! 不可变公共目录及完整身份索引；静态 JSON 只在离线种子构造时读取。
//! Modified by OpenAI - 2026-12-10。
use crate::catalog::{HeroMeta, MonsterMeta, SectionDef};
use crate::dto::{CatalogView, ResourceRecord};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;
#[path = "catalog/validation.rs"]
mod validation;

/// 在反序列化前检查原始字段，避免未知玩家状态被 serde 忽略后失去拒绝依据。
pub(crate) fn validate_public_value(value: &Value) -> Result<(), String> {
    validation::validate_public_value(value)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CatalogData {
    pub(crate) sections: Vec<SectionDef>,
    pub(crate) resources: Vec<ResourceRecord>,
    pub(crate) manifest: Vec<Value>,
    pub(crate) heroes: HashMap<String, HeroMeta>,
    pub(crate) monsters: HashMap<String, MonsterMeta>,
    pub(crate) card_names: HashMap<String, HashMap<String, String>>,
    pub(crate) matching_rules: Value,
    #[serde(default)]
    pub(crate) sources: Vec<Value>,
    #[serde(default)]
    pub(crate) relations: Vec<Value>,
    #[serde(default)]
    pub(crate) sprite_regions: Vec<Value>,
    #[serde(default)]
    pub(crate) layouts: Vec<Value>,
}

#[derive(Debug, Clone)]
pub(crate) struct CatalogSnapshot {
    pub(crate) revision: String,
    pub(crate) sequence: u64,
    pub(crate) data: CatalogData,
    resources: HashMap<String, usize>,
    identities: HashMap<String, (String, String)>,
    previews: HashMap<String, String>,
    entries: Vec<Value>,
}

impl CatalogSnapshot {
    pub(crate) fn view(&self) -> CatalogView {
        CatalogView {
            revision: self.revision.clone(),
            sequence: self.sequence,
            sections: self.data.sections.clone(),
            matching_rules: self.data.matching_rules.clone(),
        }
    }
    pub(crate) fn resource(&self, key: &str) -> Option<&ResourceRecord> {
        self.resources
            .get(key)
            .map(|index| &self.data.resources[*index])
    }
    /// 完整名称决定已登记身份；后缀解析不能覆盖此结果。
    pub(crate) fn identity(&self, canonical: &str) -> Option<(&str, &str)> {
        self.identities
            .get(canonical)
            .map(|(section, id)| (section.as_str(), id.as_str()))
    }
    pub(crate) fn entries(&self) -> Vec<Value> {
        self.entries.clone()
    }
    pub(crate) fn preview_file(&self, id: &str, section: &str, canonical: &str) -> Option<String> {
        self.resource(&format!("{section}/{canonical}"))
            .filter(|row| row.entity_id == id)
            .and_then(|row| self.previews.get(&row.key))
            .cloned()
    }
}

/// 使用同一份完整资料生成离线种子；原图摘要属于公共来源元数据。
pub(crate) fn seed() -> CatalogSnapshot {
    let raw: Vec<Value> =
        serde_json::from_str(include_str!("../../../config/resources.json")).expect("资源种子有效");
    let mut manifest: Vec<Value> =
        serde_json::from_str(include_str!("../../../config/manifest.json")).expect("清单种子有效");
    let hashes: HashMap<_, _> = raw
        .iter()
        .filter_map(|row| {
            let hash = row
                .get("sha256")?
                .as_str()
                .filter(|hash| !hash.is_empty())?;
            Some((row["canonical"].as_str()?, Value::from(hash)))
        })
        .collect();
    for row in &mut manifest {
        if let Some(hash) = row["canonical"]
            .as_str()
            .and_then(|canonical| hashes.get(canonical))
        {
            row["sha256"] = hash.clone();
        }
    }
    let data = CatalogData {
        sections: serde_json::from_str(include_str!("../../../config/sections.json"))
            .expect("部位种子有效"),
        resources: serde_json::from_value(Value::Array(raw)).expect("资源种子契约有效"),
        manifest,
        heroes: serde_json::from_str(include_str!("../../../config/heroes.json"))
            .expect("角色种子有效"),
        monsters: serde_json::from_str(include_str!("../../../config/monsters.json"))
            .expect("怪物种子有效"),
        card_names: serde_json::from_str(include_str!("../../../config/card_names.json"))
            .expect("卡牌种子有效"),
        matching_rules: serde_json::from_str(include_str!("../../../config/matching-rules.json"))
            .expect("匹配种子有效"),
        sources: vec![],
        relations: vec![],
        sprite_regions: vec![],
        layouts: vec![],
    };
    build("embedded-1", 0, data).expect("公共目录种子必须有效")
}

/// 建立一个完整快照；校验成功前不得将其发布为 current。
pub(crate) fn build(
    revision: &str,
    sequence: u64,
    mut data: CatalogData,
) -> Result<CatalogSnapshot, String> {
    validation::validate(revision, &data)?;
    let mut resources = HashMap::new();
    let mut identities = HashMap::new();
    let mut previews = HashMap::new();
    let manifest: HashMap<_, _> = data
        .manifest
        .iter()
        .filter_map(|row| Some((row["canonical"].as_str()?, row)))
        .collect();
    let mut entries = Vec::with_capacity(data.resources.len());
    for (index, row) in data.resources.iter_mut().enumerate() {
        // 官方实体展示归属可能与部位注册协议不同，例如 Hero 命名的怪物素材。
        row.registered_category = data
            .sections
            .iter()
            .find(|part| part.key == row.section)
            .map(|part| part.category.clone());
        resources.insert(row.key.clone(), index);
        identities.insert(
            row.canonical.clone(),
            (row.section.clone(), row.entity_id.clone()),
        );
        let mut value = serde_json::to_value(&row).map_err(|e| format!("资源序列化失败：{e}"))?;
        if let Some(meta) = manifest.get(row.canonical.as_str()) {
            for field in ["previewFile", "previewExt", "sha256"] {
                if let Some(v) = meta.get(field) {
                    value[field] = v.clone();
                }
            }
            if meta.get("preview").is_none_or(Value::is_null) {
                let file = meta["previewFile"]
                    .as_str()
                    .map(str::to_string)
                    .unwrap_or_else(|| {
                        format!(
                            "{}.{}",
                            row.canonical,
                            meta["previewExt"].as_str().unwrap_or("webp")
                        )
                    });
                previews.insert(row.key.clone(), file);
            }
        }
        entries.push(value);
    }
    Ok(CatalogSnapshot {
        revision: revision.into(),
        sequence,
        data,
        resources,
        identities,
        previews,
        entries,
    })
}

#[cfg(test)]
#[path = "../../../test/rust/resource_index/catalog_tests.rs"]
mod tests;
