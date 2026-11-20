//! 用途：报告实际文件的精确匹配范围与失败原因。
use crate::{
    mod_preview_matching as matching, mod_preview_resources as resources,
    mod_preview_snapshot as disk,
};
use serde_json::{json, Value};
use std::collections::BTreeSet;

/// 功能：合并官方完整声明与旧索引的槽位集合。入参：旧目标目录及可选场景。返回：精确槽位集合。异常：无。
pub(crate) fn supported(catalog: &Value, scene: Option<&Value>) -> BTreeSet<String> {
    let mut slots: BTreeSet<String> = catalog["targets"]
        .as_array()
        .into_iter()
        .flatten()
        .flat_map(|t| t["slots"].as_array().into_iter().flatten())
        .filter_map(Value::as_str)
        .map(str::to_string)
        .collect();
    slots.extend(
        catalog["officialSlots"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .filter(|s| matching::valid_slot(s))
            .map(str::to_string),
    );
    if let Some(scene) = scene {
        slots.extend(resources::bindings(scene).into_keys());
    }
    slots
}

/// 功能：区分匹配、停用、歧义和没有展示依据的文件。入参：索引、未识别名称、场景、观察及目录。返回：诊断清单。异常：无。
pub(crate) fn inventory(
    index: &disk::DiskIndex,
    unknown: &[String],
    scene: Option<&Value>,
    observed: &[Value],
    catalog: &Value,
) -> Vec<Value> {
    let supported = supported(catalog, scene);
    let current = scene.map(resources::bindings).unwrap_or_default();
    let visible = scene.map(resources::visible_bindings).unwrap_or_default();
    let mut rows = Vec::new();
    for (canonical, files) in index {
        let enabled = files.iter().filter(|p| !disk::is_disabled(p)).count();
        let mut row = observed.iter().find(|r| r["canonical"] == *canonical).cloned().unwrap_or_else(|| json!({"canonical":canonical,
            "status":if enabled>1 {"ambiguous"} else if enabled==0 {"disabled"} else {"enabled-unverified"},
            "enabledCount":enabled,"disabledCount":files.len()-enabled,
            "files":files.iter().filter_map(|p|p.file_name()).map(|s|s.to_string_lossy().into_owned()).collect::<Vec<_>>()}));
        row["coverage"] = json!(if visible.contains_key(canonical) {
            "current-page"
        } else if current.contains_key(canonical)
            && scene.is_some_and(|s| s["preview_data_version"] == 2)
        {
            "current-catalog"
        } else if supported.contains(canonical) {
            "supported-other-page"
        } else {
            "unsupported"
        });
        if !supported.contains(canonical) {
            row["reason"] = json!("文件命名可识别，但官方预览目录没有可验证的展示位置。");
        }
        rows.push(row);
    }
    rows.extend(unknown.iter().map(|name| json!({"canonical":name,"files":[name],"status":"unmapped","coverage":"unsupported",
        "reason":"文件名未精确命中官方完整槽位，或文件为不允许跟随的链接。", "suggestionsOnly":true,"suggestions":matching::suggestions(name,&supported)})));
    rows
}
