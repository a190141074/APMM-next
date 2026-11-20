//! 用途：解析场景槽位并固定可迁移覆盖素材。
use crate::mod_preview_library::{PreviewLibrary as Library, PreviewResource as ResourceEntry};
use crate::mod_preview_matching as matching;
use crate::mod_preview_snapshot::{self as disk, DiskIndex};
use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::{fs, io::Read, path::Path};

/// 功能：读取不执行迁移的库快照。入参：库文件。返回：库与原始字节摘要。异常：文件损坏或读取失败。
pub(crate) fn read_library(path: &Path) -> Result<(Library, String), String> {
    if !path.exists() {
        return Ok((Library::default(), String::new()));
    }
    let mut bytes = Vec::new();
    fs::File::open(path)
        .map_err(|e| e.to_string())?
        .take(64 * 1024 * 1024 + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() > 64 * 1024 * 1024 {
        return Err("库快照超过只读预算".into());
    }
    let lib = serde_json::from_slice(&bytes).map_err(|e| format!("库快照无法读取：{e}"))?;
    Ok((lib, disk::digest(&bytes)))
}

/// 功能：查找完整槽位的库记录，仅用于名称和哈希关联。入参：库和槽位。返回：记录或空。异常：无。
pub(crate) fn entry<'a>(lib: &'a Library, canonical: &str) -> Option<&'a ResourceEntry> {
    [&lib.heroes, &lib.monsters]
        .into_iter()
        .flat_map(|m| m.values())
        .flat_map(|h| h.sections.values())
        .find_map(|s| s.resources.get(canonical))
}

/// 功能：获取官方场景纹理的完整槽位。入参：资源。返回：完整槽位或空。异常：无。
pub(crate) fn resource_slot(resource: &Value) -> Option<String> {
    matching::resource_slot(resource)
}

/// 功能：收集同槽位全部资源引用，允许原版图片缺失但节点有绑定依据。入参：场景。返回：槽位及资源键。异常：无。
pub(crate) fn bindings(scene: &Value) -> BTreeMap<String, Vec<String>> {
    matching::bindings(scene)
}

/// 功能：仅收集实际可见节点涉及的完整槽位，排除隐藏祖先。入参：场景。返回：可见槽位及资源键。异常：无，损坏层级不列为展示。
pub(crate) fn visible_bindings(scene: &Value) -> BTreeMap<String, Vec<String>> {
    let Some(nodes) = scene["nodes"].as_array() else {
        return BTreeMap::new();
    };
    let nodes_by_id: BTreeMap<&str, &Value> = nodes
        .iter()
        .filter_map(|n| Some((n["id"].as_str()?, n)))
        .collect();
    let mut used = std::collections::BTreeSet::new();
    for node in nodes {
        let mut ancestor = Some(node);
        let mut seen = std::collections::BTreeSet::new();
        let mut visible = true;
        while let Some(current) = ancestor {
            if current["visible"].as_bool() == Some(false)
                || !seen.insert(current["id"].as_str().unwrap_or(""))
                || seen.len() > 97
            {
                visible = false;
                break;
            }
            ancestor = match current["parent"].as_str() {
                Some(id) => match nodes_by_id.get(id) {
                    Some(parent) => Some(*parent),
                    None => {
                        visible = false;
                        break;
                    }
                },
                None => None,
            };
        }
        if visible {
            if let Some(key) = node["image"]["resource"].as_str() {
                used.insert(key.to_string());
            }
        }
    }
    bindings(scene)
        .into_iter()
        .filter_map(|(slot, keys)| {
            let keys: Vec<_> = keys.into_iter().filter(|key| used.contains(key)).collect();
            if keys.is_empty() {
                None
            } else {
                Some((slot, keys))
            }
        })
        .collect()
}

/// 功能：固定当前页面实际启用图片并生成来源记录。入参：场景、库、磁盘索引、输出目录和取消检查。返回：覆盖表及观察记录。异常：预算、写入或来源变化。
pub(crate) fn prepare(
    scene: &Value,
    lib: &Library,
    index: &DiskIndex,
    target: &Path,
    checkpoint: &impl Fn() -> Result<(), String>,
) -> Result<(Value, Vec<Value>), String> {
    prepare_source(scene, lib, index, target, checkpoint, true)
}

/// 功能：固定所选来源并区分临时候选与实际应用状态。入参：场景、库、索引、输出、取消检查和实际应用标志。返回：覆盖及来源记录。异常：图片、来源或写入失败。
pub(crate) fn prepare_source(
    scene: &Value,
    lib: &Library,
    index: &DiskIndex,
    target: &Path,
    checkpoint: &impl Fn() -> Result<(), String>,
    actual: bool,
) -> Result<(Value, Vec<Value>), String> {
    let mut overrides = serde_json::Map::new();
    let mut observations = Vec::new();
    fs::create_dir_all(target.join("mods")).map_err(|e| e.to_string())?;
    let slots = if scene["preview_data_version"] == 2 {
        bindings(scene)
    } else {
        visible_bindings(scene)
    };
    for (slot, keys) in slots {
        checkpoint()?;
        let library = entry(lib, &slot);
        let (mut row, bytes) = disk::observe(
            &slot,
            index,
            library
                .and_then(|r| r.active_hash.as_deref())
                .filter(|_| actual),
            checkpoint,
        )?;
        matching::annotate(scene, &slot, &mut row);
        if let Some(bytes) = bytes {
            let hash = row["hash"].as_str().ok_or("覆盖图片缺少哈希")?.to_string();
            let matched = library.and_then(|r| r.files.iter().find(|f| f.hash == hash));
            row["source"] = json!(if !actual {
                "temporary-candidate"
            } else if matched.is_some() {
                "library"
            } else {
                "external"
            });
            if !actual {
                row["status"] = json!("temporary");
            }
            row["name"] = json!(matched.map(|f| f.source_name.as_str()).unwrap_or(&slot));
            if let Some(candidate) = matched {
                row["provenance"] = json!(candidate.info.provenance);
            }
            for key in keys {
                let resource = &scene["resources"][&key];
                let path = format!(
                    "mods/{}.png",
                    disk::digest(format!("{key}:{hash}").as_bytes())
                );
                let (content, width, height) = crate::mod_preview_atlas::derive(
                    resource,
                    &bytes,
                    row["width"].as_u64().unwrap_or(1) as u32,
                    row["height"].as_u64().unwrap_or(1) as u32,
                )?;
                let alpha_bounds = alpha_bounds(&content)?;
                fs::write(target.join(&path), &content).map_err(|e| e.to_string())?;
                overrides.insert(key, json!({"path":path,"width":width,"height":height,"application_slot":slot,"hash":hash,"source":row["source"],"name":row["name"],"alpha_bounds":alpha_bounds,"sha256":disk::digest(&content)}));
            }
        }
        observations.push(row);
    }
    Ok((Value::Object(overrides), observations))
}

/// 功能：拒绝绝对路径、父级跳转和非法文件名。入参：相对资源名。返回：是否安全。异常：无。
pub(crate) fn safe_relative(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 240
        && !value.starts_with('/')
        && value
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"_./-".contains(&c))
        && value
            .split('/')
            .all(|part| !part.is_empty() && part != "." && part != "..")
}

/// 功能：复制官方缓存，避免硬链接使快照随外部修改而变化。入参：官方源目录、目标及相对资源路径。返回：是否存在原图。异常：越界或写入失败。
pub(crate) fn copy_official(base: &Path, target: &Path, relative: &str) -> Result<bool, String> {
    if !safe_relative(relative) {
        return Err("场景素材相对路径无效".into());
    }
    let source = base.join(relative);
    if !source.exists() {
        return Ok(false);
    }
    let real = source.canonicalize().map_err(|e| e.to_string())?;
    if !real.starts_with(base.canonicalize().map_err(|e| e.to_string())?) {
        return Err("官方素材越出场景缓存".into());
    }
    if fs::symlink_metadata(&source)
        .map_err(|e| e.to_string())?
        .file_type()
        .is_symlink()
    {
        return Err("官方素材不能是符号链接".into());
    }
    let destination = target.join(relative);
    fs::create_dir_all(destination.parent().ok_or("素材目录无效")?).map_err(|e| e.to_string())?;
    if !destination.exists() {
        fs::copy(&source, &destination)
            .map_err(|e| format!("{} → {}：{e}", source.display(), destination.display()))?;
    }
    Ok(true)
}

/// 功能：读取覆盖图片的非透明像素范围。入参：已限制尺寸的 PNG 字节。返回：像素边界或空。异常：图片解码失败。
fn alpha_bounds(bytes: &[u8]) -> Result<Value, String> {
    let image = image::load_from_memory_with_format(bytes, image::ImageFormat::Png)
        .map_err(|e| e.to_string())?
        .to_rgba8();
    let (mut left, mut top, mut right, mut bottom) = (image.width(), image.height(), 0, 0);
    for (x, y, pixel) in image.enumerate_pixels() {
        if pixel[3] > 0 {
            left = left.min(x);
            top = top.min(y);
            right = right.max(x + 1);
            bottom = bottom.max(y + 1);
        }
    }
    Ok(if right == 0 {
        Value::Null
    } else {
        json!([left, top, right, bottom])
    })
}
