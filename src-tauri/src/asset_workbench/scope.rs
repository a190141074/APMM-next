//! 首次定向提取的公共目录选项与请求规范化；不读取游戏包或依赖全量索引。
//! Modified by OpenAI - 2026-12-10。分类和名称沿用调用方固定的公共资料。
use super::*;

/// 当前公共资料提供可选方向，计数只来自已加载索引，零不代表当前游戏没有该资源。
pub(super) fn extend_facets(mut current: AssetFacets, lib: &Library) -> AssetFacets {
    let mut categories: BTreeMap<_, _> = current
        .categories
        .drain(..)
        .map(|row| (row.key.clone(), row))
        .collect();
    let mut sections: BTreeMap<_, _> = current
        .sections
        .drain(..)
        .map(|row| ((row.category.clone(), row.key.clone()), row))
        .collect();
    let mut entities: BTreeMap<_, _> = current
        .entities
        .drain(..)
        .map(|row| ((row.category.clone(), row.id.clone()), row))
        .collect();
    for definition in section_defs() {
        let category = crate::resource_rules::view_category(&definition.key);
        categories
            .entry(category.clone())
            .or_insert_with(|| AssetFacet {
                key: category.clone(),
                label: category_label(&category),
                count: 0,
            });
        sections
            .entry((category.clone(), definition.key.clone()))
            .or_insert(AssetSectionFacet {
                key: definition.key,
                label: definition.label,
                category,
                count: 0,
            });
    }
    for value in crate::workspace_catalog::entries() {
        let (Some(section), Some(canonical), Some(id)) = (
            value["section"].as_str(),
            value["canonical"].as_str(),
            value["entityId"].as_str(),
        ) else {
            continue;
        };
        let row = crate::workspace_catalog::record(lib, section, canonical, id);
        let category = row.category;
        categories
            .entry(category.clone())
            .or_insert_with(|| AssetFacet {
                key: category.clone(),
                label: category_label(&category),
                count: 0,
            });
        // 同一部位可能包含不同官方实体类型，保留展示分类与部位的组合而非按前缀合并。
        sections
            .entry((category.clone(), row.section.clone()))
            .or_insert(AssetSectionFacet {
                key: row.section,
                label: row.section_label,
                category: category.clone(),
                count: 0,
            });
        entities
            .entry((category.clone(), row.entity_id.clone()))
            .or_insert(AssetEntityFacet {
                id: row.entity_id,
                name: row.entity_name,
                category,
                count: 0,
            });
    }
    AssetFacets {
        categories: categories.into_values().collect(),
        sections: sections.into_values().collect(),
        entities: entities.into_values().collect(),
    }
}

fn encode_query(query: &AssetQuery) -> Value {
    let mut value = json!({});
    if let Some(category) = query
        .category
        .as_ref()
        .filter(|v| !v.is_empty() && v.as_str() != "all")
    {
        value["category"] = json!(category);
    }
    for (key, entries) in [
        ("sections", &query.sections),
        ("entityIds", &query.entity_ids),
        ("ids", &query.ids),
    ] {
        if !entries.is_empty() {
            value[key] = json!(entries);
        }
    }
    if let Some(search) = query.search.as_ref().filter(|v| !v.trim().is_empty()) {
        value["search"] = json!(search.trim());
    }
    value
}

/// 中文名从可信配置解析为对象身份，其余资源名词元继续交由当前目录匹配，未知名称不退回全部。
fn named_queries(query: &AssetQuery, lib: &Library) -> Result<Vec<Value>, String> {
    let terms: Vec<_> = query
        .search
        .as_deref()
        .unwrap_or_default()
        .split_whitespace()
        .collect();
    let names: Vec<_> = terms.iter().filter(|term| !term.is_ascii()).collect();
    if names.is_empty() {
        return Ok(vec![encode_query(query)]);
    }
    let remaining = terms
        .iter()
        .filter(|term| term.is_ascii())
        .copied()
        .collect::<Vec<_>>()
        .join(" ");
    let mut matches = BTreeMap::<String, BTreeSet<String>>::new();
    for entity in extend_facets(AssetFacets::default(), lib).entities {
        if query
            .category
            .as_deref()
            .is_some_and(|v| !v.is_empty() && v != "all" && v != entity.category)
            || (!query.entity_ids.is_empty() && !query.entity_ids.contains(&entity.id))
        {
            continue;
        }
        let name = entity.name.to_lowercase();
        if names.iter().all(|term| name.contains(&term.to_lowercase())) {
            matches
                .entry(entity.category)
                .or_default()
                .insert(entity.id);
        }
    }
    if matches.is_empty() {
        return Err("未找到这个中文名称对应的对象；请使用对象选择器、ID 或完整资源名。".into());
    }
    Ok(matches
        .into_iter()
        .map(|(category, ids)| {
            let mut resolved = query.clone();
            resolved.category = Some(category);
            resolved.entity_ids = ids.into_iter().collect();
            resolved.search = Some(remaining.clone());
            encode_query(&resolved)
        })
        .collect())
}

/// 仅新范围请求拒绝未知约束，避免借用旧查询协议时被反序列化静默丢弃。
fn validate_fields(value: &Value, allowed: &[&str], label: &str) -> Result<(), String> {
    let fields = value
        .as_object()
        .ok_or_else(|| format!("{label}必须为对象。"))?;
    if let Some(key) = fields.keys().find(|key| !allowed.contains(&key.as_str())) {
        return Err(format!("{label}包含不支持的字段：{key}。"));
    }
    Ok(())
}

/// 构建不带旧索引指纹的定向请求；字段校验失败即停止，不能静默扩大为全量或丢弃状态筛选。
pub(super) fn request(args: &Value, lib: &Library) -> Result<Value, String> {
    validate_fields(args, &["command", "queries", "excludedIds"], "范围请求")?;
    let raw_queries = args["queries"].as_array().ok_or("缺少有效提取范围")?;
    if raw_queries.is_empty() || raw_queries.len() > 100 {
        return Err("请选择 1～100 个具体范围。".into());
    }
    for query in raw_queries {
        validate_fields(
            query,
            &[
                "category",
                "sections",
                "entityIds",
                "ids",
                "search",
                "status",
                "offset",
                "limit",
            ],
            "提取范围",
        )?;
    }
    let queries: Vec<AssetQuery> =
        serde_json::from_value(args["queries"].clone()).map_err(|_| "缺少有效提取范围")?;
    let supported: HashSet<_> = section_defs()
        .into_iter()
        .map(|row| crate::resource_rules::view_category(&row.key))
        .collect();
    let mut normalized = Vec::new();
    for query in queries {
        validate_query(&query)?;
        if query
            .status
            .as_deref()
            .is_some_and(|v| !v.is_empty() && v != "all")
        {
            return Err("按提取状态筛选时，请先加载范围，再勾选具体图片提取。".into());
        }
        if query.ids.iter().any(|id| id.is_empty() || id.len() > 2048) {
            return Err("图片标识无效。".into());
        }
        // 已发现图片的精确身份可以保留 UI 筛选约束，但不能据此启动新的通用图片发现。
        let explicit_ids = !query.ids.is_empty();
        if query.category.as_deref().is_some_and(|v| {
            v != "all"
                && !v.is_empty()
                && !supported.contains(v)
                && !(explicit_ids && matches!(v, "ui" | "unclassified"))
        }) {
            return Err("此范围需要显式深度扫描，请先选择具名资产分类。".into());
        }
        if !query.sections.is_empty()
            && query.sections.iter().any(|key| {
                !section_defs().iter().any(|part| &part.key == key)
                    && !(explicit_ids
                        && matches!(key.as_str(), "ui_sprites" | "ui_atlases" | "unclassified"))
            })
        {
            return Err("部位不支持直接定向提取。".into());
        }
        if encode_query(&query)
            .as_object()
            .is_none_or(|value| value.is_empty())
        {
            return Err("请先选择分类、部位、对象或搜索条件；全量扫描是独立操作。".into());
        }
        normalized.extend(named_queries(&query, lib)?);
    }
    let excluded: Vec<String> = serde_json::from_value(
        args.get("excludedIds")
            .cloned()
            .unwrap_or_else(|| json!([])),
    )
    .map_err(|_| "排除列表无效")?;
    if excluded.len() > MAX_ITEMS || excluded.iter().any(|id| id.is_empty() || id.len() > 2048) {
        return Err("排除列表过大或含无效标识。".into());
    }
    let request = json!({"schemaVersion":1,"queries":normalized,"excludedIds":excluded});
    if serde_json::to_vec(&request)
        .map_err(|e| e.to_string())?
        .len()
        > 32 * 1024 * 1024
    {
        return Err("提取范围请求超过 32 MiB。".into());
    }
    Ok(request)
}
