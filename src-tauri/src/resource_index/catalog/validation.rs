//! 公共资料的有界校验；身份、来源、区域和布局均为数据，不执行资料中的代码。
//! Modified by OpenAI - 2026-12-10。
use super::{CatalogData, Value};
use regex::RegexBuilder;
use std::collections::{HashMap, HashSet};

fn token(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 256
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
}
fn relative(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 512
        && !value.contains(['\\', ':'])
        && value
            .split('/')
            .all(|part| !part.is_empty() && !matches!(part, "." | ".."))
}
fn text<'a>(row: &'a Value, field: &str) -> Result<&'a str, String> {
    row[field]
        .as_str()
        .filter(|v| !v.is_empty() && v.len() <= 4096)
        .ok_or_else(|| format!("资料字段 {field} 必须是有界非空文本"))
}

/// 使用 Rust 与插件 Python 都支持的正则子集，拒绝隐式算法扩展。
fn section_regex(pattern: &str) -> Result<regex::Regex, String> {
    if pattern.len() > 4096
        || !pattern.is_ascii()
        || pattern
            .match_indices("(?")
            .any(|(i, _)| !pattern[i..].starts_with("(?:"))
        || pattern.as_bytes().windows(2).any(|pair| {
            pair[0] == b'\\'
                && (pair[1].is_ascii_digit() || matches!(pair[1], b'k' | b'g' | b'p' | b'P' | b'z'))
        })
        || pattern.contains("\\x{")
        || pattern.contains("\\u{")
        || pattern.contains("&&")
        || pattern.contains("~~")
    {
        return Err("部位正则超出 Rust/Python 共享能力".into());
    }
    let re = RegexBuilder::new(pattern)
        .size_limit(256 * 1024)
        .build()
        .map_err(|error| format!("部位正则无效：{error}"))?;
    if re.captures_len() < 2 {
        return Err("部位正则必须提供实体捕获组".into());
    }
    Ok(re)
}

pub(super) fn validate(revision: &str, data: &CatalogData) -> Result<(), String> {
    if revision.is_empty()
        || revision.len() > 96
        || !revision.as_bytes()[0].is_ascii_alphanumeric()
        || !revision
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"._-".contains(&byte))
    {
        return Err("资料修订无效".into());
    }
    if data.sections.is_empty()
        || data.sections.len() > 256
        || data.resources.is_empty()
        || data.resources.len() > 100_000
        || data.manifest.len() > 100_000
    {
        return Err("公共目录条目数量越界".into());
    }
    let mut sections = HashMap::new();
    for section in &data.sections {
        if !token(&section.key)
            || !token(&section.category)
            || !token(&section.group)
            || !relative(&section.asset_dir)
            || section.label.is_empty()
            || section.label.len() > 512
        {
            return Err(format!("部位定义无效：{}", section.key));
        }
        let regex = section_regex(&section.regex)?;
        if sections.insert(section.key.as_str(), regex).is_some() {
            return Err(format!("重复部位：{}", section.key));
        }
    }
    let mut keys = HashSet::new();
    let mut identities = HashMap::new();
    for row in &data.resources {
        let re = sections
            .get(row.section.as_str())
            .ok_or_else(|| format!("未知部位：{}", row.section))?;
        if !token(&row.canonical)
            || !token(&row.entity_id)
            || !token(&row.category)
            || row.key != format!("{}/{}", row.section, row.canonical)
            || row.full_name != row.canonical
            || row.application_slot != row.canonical
            || re.captures(&row.canonical).and_then(|c| c.get(1)).is_none()
        {
            return Err(format!("资源完整身份或部位格式无效：{}", row.key));
        }
        if !keys.insert(row.key.as_str()) {
            return Err(format!("重复完整资源键：{}", row.key));
        }
        if identities
            .insert(
                row.canonical.as_str(),
                (row.section.as_str(), row.entity_id.as_str()),
            )
            .is_some()
        {
            return Err(format!("完整名称存在歧义：{}", row.canonical));
        }
        if !row.files.is_empty()
            || row.active_hash.is_some()
            || row.disabled
            || row.original_url.is_some()
            || row.outimg_path.is_some()
        {
            return Err(format!("公共资源包含用户状态或本地路径：{}", row.key));
        }
        if row.registered_category.as_ref().is_some_and(|category| {
            data.sections
                .iter()
                .find(|part| part.key == row.section)
                .is_none_or(|part| category != &part.category)
        }) {
            return Err(format!("注册分类与部位协议冲突：{}", row.key));
        }
        guard(&serde_json::to_value(row).map_err(|e| e.to_string())?, 0)?;
    }
    let mut manifest_keys = HashSet::new();
    for row in &data.manifest {
        guard(row, 0)?;
        let canonical = text(row, "canonical")?;
        let id = row["heroId"]
            .as_str()
            .or_else(|| row["entityId"].as_str())
            .ok_or("清单缺少实体身份")?;
        if identities.get(canonical).copied() != Some((text(row, "section")?, id)) {
            return Err(format!("清单引用未知或矛盾身份：{canonical}"));
        }
        if !manifest_keys.insert(canonical) {
            return Err(format!("重复预览清单身份：{canonical}"));
        }
        if row
            .get("previewFile")
            .is_some_and(|value| !value.as_str().is_some_and(relative))
        {
            return Err("预览文件路径无效".into());
        }
        if let Some(hash) = row.get("sha256").filter(|value| !value.is_null()) {
            digest(hash)?;
        }
    }
    guard(
        &serde_json::to_value(&data.heroes).map_err(|e| e.to_string())?,
        0,
    )?;
    guard(
        &serde_json::to_value(&data.monsters).map_err(|e| e.to_string())?,
        0,
    )?;
    guard(
        &serde_json::to_value(&data.card_names).map_err(|e| e.to_string())?,
        0,
    )?;
    matching(data, &keys, &identities)?;
    professional(data, &keys)
}

fn matching(
    data: &CatalogData,
    keys: &HashSet<&str>,
    identities: &HashMap<&str, (&str, &str)>,
) -> Result<(), String> {
    let rules = &data.matching_rules;
    guard(rules, 0)?;
    let aliases = rules["aliases"]
        .as_object()
        .ok_or("匹配 aliases 必须是对象")?;
    let overrides = rules["overrides"]
        .as_object()
        .ok_or("匹配 overrides 必须是对象")?;
    if !rules["rejected"]
        .as_array()
        .is_some_and(|rows| rows.iter().all(Value::is_string))
    {
        return Err("匹配 rejected 必须是文本列表".into());
    }
    for row in aliases.values() {
        let values = row.as_array().ok_or("匹配 aliases 必须是文本列表")?;
        if values.iter().any(|value| {
            !value
                .as_str()
                .is_some_and(|key| keys.contains(key) || identities.contains_key(key))
        }) {
            return Err("匹配别名引用未知资源".into());
        }
    }
    if overrides
        .values()
        .any(|value| !value.as_str().is_some_and(|key| keys.contains(key)))
    {
        return Err("匹配覆盖引用未知资源".into());
    }
    Ok(())
}

fn digest(value: &Value) -> Result<(), String> {
    if !value
        .as_str()
        .is_some_and(|hash| hash.len() == 64 && hash.bytes().all(|b| b.is_ascii_hexdigit()))
    {
        return Err("来源摘要必须是 SHA-256".into());
    }
    Ok(())
}

/// 递归限制惰性元数据，防止公共资料夹带玩家状态或可执行内容。
fn guard(value: &Value, depth: usize) -> Result<(), String> {
    if depth > 12 {
        return Err("专业资料嵌套深度越界".into());
    }
    match value {
        Value::String(text) if text.len() > 4096 => return Err("资料文本长度越界".into()),
        Value::Array(rows) => {
            if rows.len() > 100_000 {
                return Err("资料列表数量越界".into());
            }
            for row in rows {
                guard(row, depth + 1)?;
            }
        }
        Value::Object(fields) => {
            if fields.len() > 100_000 {
                return Err("资料字段数量越界".into());
            }
            for (key, row) in fields {
                if matches!(
                    key.as_str(),
                    "script" | "code" | "command" | "executable" | "path"
                ) {
                    return Err("公共资料不能声明脚本、命令或本地路径".into());
                }
                if matches!(
                    key.as_str(),
                    "files" | "activeHash" | "originalUrl" | "outimgPath" | "disabled"
                ) && !row.is_null()
                    && row != &Value::Bool(false)
                    && !row.as_array().is_some_and(Vec::is_empty)
                {
                    return Err("公共资料包含用户状态".into());
                }
                if key.len() > 512 {
                    return Err("资料字段名称越界".into());
                }
                guard(row, depth + 1)?;
            }
        }
        _ => {}
    }
    Ok(())
}

pub(super) fn validate_public_value(value: &Value) -> Result<(), String> {
    guard(value, 0)
}

fn reference(
    row: &Value,
    field: &str,
    known: &HashSet<&str>,
    optional: bool,
) -> Result<(), String> {
    if optional && row.get(field).is_none_or(Value::is_null) {
        return Ok(());
    }
    let key = text(row, field)?;
    if !known.contains(key) {
        return Err(format!("专业资料引用不存在：{field}={key}"));
    }
    Ok(())
}

fn professional<'a>(data: &'a CatalogData, keys: &HashSet<&'a str>) -> Result<(), String> {
    for rows in [
        &data.sources,
        &data.relations,
        &data.sprite_regions,
        &data.layouts,
    ] {
        if rows.len() > 100_000 {
            return Err("专业资料数量越界".into());
        }
        for row in rows {
            guard(row, 0)?;
        }
    }
    let mut known = keys.clone();
    let mut sources = HashMap::new();
    for row in &data.sources {
        let id = text(row, "id")?;
        text(row, "snapshot")?;
        text(row, "kind")?;
        if !known.insert(id) {
            return Err(format!("重复来源身份：{id}"));
        }
        sources.insert(id, row);
        reference(row, "resourceKey", keys, true)?;
        if let Some(hash) = row.get("sha256").filter(|value| !value.is_null()) {
            digest(hash)?;
        }
        for field in ["width", "height", "bytes"] {
            if row
                .get(field)
                .is_some_and(|value| !value.as_u64().is_some_and(|n| n > 0 && n <= 1 << 40))
            {
                return Err(format!("来源 {field} 数值越界"));
            }
        }
    }
    for row in &data.relations {
        reference(row, "from", &known, false)?;
        reference(row, "to", &known, false)?;
        text(row, "kind")?;
    }
    let mut region_ids = HashSet::new();
    for row in &data.sprite_regions {
        let id = text(row, "id")?;
        if !region_ids.insert(id) {
            return Err(format!("重复精灵区域：{id}"));
        }
        reference(row, "resourceKey", keys, true)?;
        reference(row, "atlasKey", &known, false)?;
        let revision = text(row, "sourceRevision")?;
        let rect = vector(row, "rect", 4)?;
        let original = vector(row, "originalSize", 2)?;
        vector(row, "offset", 2)?;
        if rect[0] < 0.0
            || rect[1] < 0.0
            || rect[2] <= 0.0
            || rect[3] <= 0.0
            || original.iter().any(|n| *n <= 0.0)
            || !row["rotated"].is_boolean()
        {
            return Err("精灵区域尺寸或旋转状态无效".into());
        }
        if let Some(source) = sources.get(text(row, "atlasKey")?) {
            if text(source, "snapshot")? != revision {
                return Err("精灵区域来源修订不一致".into());
            }
            for (field, extent) in [("width", rect[0] + rect[2]), ("height", rect[1] + rect[3])] {
                if source[field].as_f64().is_some_and(|limit| extent > limit) {
                    return Err("精灵区域超出图集边界".into());
                }
            }
        }
        if let Some(hash) = row.get("sourceSha256").filter(|value| !value.is_null()) {
            digest(hash)?;
            if let Some(source) = sources.get(text(row, "atlasKey")?) {
                if source
                    .get("sha256")
                    .filter(|value| !value.is_null())
                    .is_some_and(|expected| expected != hash)
                {
                    return Err("精灵区域与来源摘要不一致".into());
                }
            }
        }
    }
    let mut layout_ids = HashSet::new();
    for row in &data.layouts {
        let id = text(row, "id")?;
        text(row, "revision")?;
        if !layout_ids.insert(id) {
            return Err(format!("重复布局身份：{id}"));
        }
        let nodes = row["nodes"].as_array().ok_or("布局节点必须是列表")?;
        let mut node_ids = HashSet::new();
        for node in nodes {
            if !node_ids.insert(text(node, "id")?) {
                return Err("重复布局节点身份".into());
            }
            reference(node, "resourceKey", keys, true)?;
            reference(node, "sourceReference", &known, true)?;
            if node
                .get("spriteRegionId")
                .is_some_and(|value| !value.as_str().is_some_and(|id| region_ids.contains(id)))
            {
                return Err("布局节点引用未知精灵区域".into());
            }
            if let Some(source_id) = node["sourceReference"].as_str() {
                if let Some(source) = sources.get(source_id) {
                    if node
                        .get("sourceRevision")
                        .is_some_and(|revision| revision != &source["snapshot"])
                        || node
                            .get("sourceSha256")
                            .is_some_and(|hash| hash != &source["sha256"])
                    {
                        return Err("布局节点与来源修订或摘要不一致".into());
                    }
                }
            }
        }
    }
    Ok(())
}

fn vector(row: &Value, field: &str, length: usize) -> Result<Vec<f64>, String> {
    let values = row[field]
        .as_array()
        .filter(|values| values.len() == length)
        .ok_or_else(|| format!("精灵区域 {field} 维度无效"))?;
    values
        .iter()
        .map(|value| {
            value
                .as_f64()
                .filter(|n| n.is_finite() && n.abs() <= 1_000_000.0)
                .ok_or_else(|| format!("精灵区域 {field} 数值越界"))
        })
        .collect()
}
