//! 用途：按官方声明解析完整槽位并提供只读匹配证据。
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};

/// 功能：限制槽位为单一资源名，防止路径或控制字符进入匹配。入参：官方资源名。返回：是否有效。异常：无。
pub(crate) fn valid_slot(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 240
        && name != "."
        && name != ".."
        && name
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"_.-".contains(&c))
}

/// 功能：读取官方声明的资源槽位，兼容旧静态快照的已有命名规则。入参：场景。返回：完整槽位与资源键。异常：无，损坏声明不参与匹配。
pub(crate) fn bindings(scene: &Value) -> BTreeMap<String, Vec<String>> {
    let mut result: BTreeMap<String, Vec<String>> = BTreeMap::new();
    if scene["preview_matching_version"] == 1 {
        for (slot, declaration) in scene["preview_slot_manifest"]
            .as_object()
            .into_iter()
            .flatten()
        {
            if !valid_slot(slot) || declaration["matchRule"] != "official-exact-slot" {
                continue;
            }
            for key in declaration["resourceKeys"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
            {
                result
                    .entry(slot.clone())
                    .or_default()
                    .push(key.to_string());
            }
        }
    } else {
        for (key, resource) in scene["resources"].as_object().into_iter().flatten() {
            if let Some(slot) = resource_slot(resource) {
                result.entry(slot).or_default().push(key.clone());
            }
        }
        for node in scene["nodes"].as_array().into_iter().flatten() {
            if let (Some(slot), Some(key)) = (
                node["binding"]["application_slot"].as_str(),
                node["image"]["resource"].as_str(),
            ) {
                if crate::parse_filename(slot).is_some_and(|parsed| parsed.canonical == slot) {
                    result.entry(slot.into()).or_default().push(key.into());
                }
            }
        }
    }
    for keys in result.values_mut() {
        keys.sort();
        keys.dedup();
    }
    result
}

/// 功能：优先承认官方声明的新槽位，保留旧命名规则的清单诊断能力。入参：文件主体及官方槽位集合。返回：精确槽位或空。异常：无。
pub(crate) fn identify(name: &str, declared: &BTreeSet<String>) -> Option<String> {
    if valid_slot(name) && declared.contains(name) {
        return Some(name.into());
    }
    crate::parse_filename(name)
        .filter(|p| p.canonical == name)
        .map(|p| p.canonical)
}

/// 功能：为未匹配名称列出用途不同的候选供人工排查，不产生替换。入参：文件名及官方槽位。返回：最多六个提示。异常：无。
pub(crate) fn suggestions(name: &str, declared: &BTreeSet<String>) -> Vec<String> {
    let normal = name.strip_suffix(".disabled").unwrap_or(name);
    let stem = normal.rsplit_once('.').map(|(s, _)| s).unwrap_or(normal);
    let prefix = stem.rsplit_once('_').map(|(p, _)| p).unwrap_or(stem);
    declared
        .iter()
        .filter(|slot| {
            slot.eq_ignore_ascii_case(stem)
                || slot
                    .strip_prefix(prefix)
                    .is_some_and(|tail| tail.starts_with('_'))
        })
        .take(6)
        .cloned()
        .collect()
}

/// 功能：附加官方对象用途、原图缺失与尺寸诊断，保持原始像素尺寸。入参：场景、槽位及观察记录。返回：无。异常：无。
pub(crate) fn annotate(scene: &Value, slot: &str, row: &mut Value) {
    let declaration = &scene["preview_slot_manifest"][slot];
    row["matchRule"] = json!(if scene["preview_matching_version"] == 1 {
        "official-exact-slot"
    } else {
        "legacy-exact-slot"
    });
    row["references"] = declaration["references"].clone();
    row["officialStatus"] = declaration["officialStatus"].clone();
    if !declaration["failure"].is_null() {
        row["officialFailure"] = declaration["failure"].clone();
    }
    if row["status"] != "applied" {
        return;
    }
    let official = scene["resources"]
        .as_object()
        .into_iter()
        .flatten()
        .map(|(_, v)| v)
        .find(|r| {
            r["application_slot"] == slot && r["atlas_resource"].is_null() && r["width"].is_number()
        });
    if let Some(official) = official {
        if official["width"] != row["width"] || official["height"] != row["height"] {
            row["dimensionDiagnostic"] = json!({"code":"dimensions-differ", "official":[official["width"],official["height"]],
                "actual":[row["width"],row["height"]], "message":"替换图尺寸与官方原图不同；保留官方偏移、缩放和裁剪规则，可能完全移出可见范围。"});
        }
    }
}

/// 功能：兼容旧快照按完整名称解析资源身份。入参：旧资源记录。返回：完整槽位或空。异常：无。
pub(crate) fn resource_slot(resource: &Value) -> Option<String> {
    resource["application_slot"]
        .as_str()
        .or(resource["source"]["resource_name"].as_str())
        .or(resource["atlas_resource"].as_str())
        .filter(|s| crate::parse_filename(s).is_some_and(|p| p.canonical == *s))
        .map(str::to_string)
}
