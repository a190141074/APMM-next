//! 图片资产工作台的索引、范围和任务适配。修改记录：2026-11-26，新增工作台。
//! Modified by OpenAI - 2026-12-10。读取与导出固定公共资料，拒绝已过期的界面归属。
#[cfg(not(test))]
mod export;
#[cfg(test)]
pub(crate) mod export;
mod index;
#[cfg(test)]
use index::validate_index;
mod scope;
#[cfg(test)]
#[path = "../../../test/rust/asset_workbench/scoped_tests.rs"]
mod scoped_tests;
use index::{checked_image, load_index};
pub(crate) mod probe;
mod types;
use crate::*;
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};
use tauri::Manager;
pub use types::*;

const MAX_ITEMS: usize = 500_000;
const MAX_INDEX_BYTES: u64 = 128 * 1024 * 1024;
const MAX_SCOPE_BYTES: usize = 2 * 1024 * 1024;

pub(crate) fn root() -> PathBuf {
    data_dir().join("assets")
}

/// 确认过的 canonical 身份优先；通用图集切片不会因为名字相似而取得替换槽位。
fn enrich(rows: &mut [AssetRecord], lib: &Library) {
    for row in rows {
        row.resource_key = None;
        if row.kind != "texture" {
            continue;
        }
        let Some(canonical) = row.canonical.as_deref() else {
            continue;
        };
        let Some(parsed) = parse_filename(canonical) else {
            continue;
        };
        let resource =
            crate::workspace_catalog::record(lib, &parsed.section_key, canonical, &parsed.hero_id);
        row.category = resource.category;
        row.section = resource.section;
        row.entity_id = Some(resource.entity_id);
        row.entity_name = Some(resource.entity_name);
        row.resource_key = Some(resource.key);
    }
}

fn matches_query(row: &AssetRecord, query: &AssetQuery) -> bool {
    if row.status == "retired" && query.status.as_deref() != Some("retired") {
        return false;
    }
    if !query.ids.is_empty() && !query.ids.contains(&row.id) {
        return false;
    }
    if query
        .category
        .as_deref()
        .is_some_and(|v| !v.is_empty() && v != "all" && v != row.category)
    {
        return false;
    }
    if !query.sections.is_empty() && !query.sections.contains(&row.section) {
        return false;
    }
    if !query.entity_ids.is_empty()
        && !row
            .entity_id
            .as_ref()
            .is_some_and(|id| query.entity_ids.contains(id))
    {
        return false;
    }
    if query
        .status
        .as_deref()
        .is_some_and(|v| !v.is_empty() && v != "all" && v != row.status)
    {
        return false;
    }
    let search = query
        .search
        .as_deref()
        .unwrap_or_default()
        .trim()
        .to_lowercase();
    if search.is_empty() {
        return true;
    }
    let haystack = format!(
        "{} {} {} {} {} {}",
        row.name,
        row.canonical.as_deref().unwrap_or_default(),
        row.entity_id.as_deref().unwrap_or_default(),
        row.entity_name.as_deref().unwrap_or_default(),
        row.package_name.as_deref().unwrap_or_default(),
        row.section
    )
    .to_lowercase();
    search
        .split_whitespace()
        .all(|word| haystack.contains(word))
}

pub(super) fn category_label(key: &str) -> String {
    match key {
        "heroes" => "角色",
        "monsters" => "怪物",
        "cards" => "卡面",
        "lands" => "地块",
        "dice" => "骰子",
        "items" => "道具",
        "chips" => "筹码",
        "cursors" => "鼠标",
        "maps" => "地图与事件",
        "cosmetics" => "装扮",
        "ui" => "界面素材",
        "unclassified" => "其他／未分类",
        _ => key,
    }
    .into()
}

fn facets(rows: &[AssetRecord]) -> AssetFacets {
    let defs = section_defs();
    let mut categories = BTreeMap::<String, usize>::new();
    let mut sections = BTreeMap::<(String, String), usize>::new();
    let mut entities = BTreeMap::<(String, String, String), usize>::new();
    for row in rows.iter().filter(|row| row.status != "retired") {
        *categories.entry(row.category.clone()).or_default() += 1;
        *sections
            .entry((row.category.clone(), row.section.clone()))
            .or_default() += 1;
        if let Some(id) = &row.entity_id {
            *entities
                .entry((
                    row.category.clone(),
                    id.clone(),
                    row.entity_name.clone().unwrap_or_else(|| id.clone()),
                ))
                .or_default() += 1;
        }
    }
    AssetFacets {
        categories: categories
            .into_iter()
            .map(|(key, count)| AssetFacet {
                label: category_label(&key),
                key,
                count,
            })
            .collect(),
        sections: sections
            .into_iter()
            .map(|((category, key), count)| AssetSectionFacet {
                label: defs
                    .iter()
                    .find(|d| d.key == key)
                    .map(|d| d.label.clone())
                    .unwrap_or_else(|| match key.as_str() {
                        "fgui" => "图集素材".into(),
                        "ui_sprites" => "界面独立素材".into(),
                        "ui_atlases" => "界面整图集".into(),
                        "texture" => "纹理".into(),
                        _ => key.clone(),
                    }),
                key,
                category,
                count,
            })
            .collect(),
        entities: entities
            .into_iter()
            .map(|((category, id, name), count)| AssetEntityFacet {
                id,
                name,
                category,
                count,
            })
            .collect(),
    }
}

fn validate_query(query: &AssetQuery) -> Result<(), String> {
    if query.ids.len() > MAX_ITEMS
        || query.sections.len() > 500
        || query.entity_ids.len() > 10000
        || query.search.as_ref().is_some_and(|v| v.len() > 1024)
    {
        return Err("资产筛选条件过大".into());
    }
    Ok(())
}

/// 新插件的来源索引同时绑定公共资料，旧无修订索引保留原兼容读取流程。
fn validate_public_revision(index: &AssetIndex) -> Result<(), String> {
    if index
        .catalog_revision
        .as_deref()
        .is_some_and(|revision| revision != crate::resource_index::current().revision)
    {
        return Err("资产清单的公共目录已变化，请重新准备范围或扫描后再选择。".into());
    }
    Ok(())
}

fn query_index(
    mut index: AssetIndex,
    query: AssetQuery,
    lib: &Library,
    root: &Path,
) -> Result<AssetQueryResult, String> {
    validate_public_revision(&index)?;
    validate_query(&query)?;
    enrich(&mut index.resources, lib);
    let facets = scope::extend_facets(facets(&index.resources), lib);
    let coverage = index.coverage.clone().unwrap_or_else(|| {
        if index.scanned_at == 0 {
            "none"
        } else {
            "full"
        }
        .into()
    });
    let mut rows: Vec<_> = index
        .resources
        .into_iter()
        .filter(|row| matches_query(row, &query))
        .collect();
    rows.sort_by(|a, b| {
        (&a.category, &a.entity_id, &a.section, &a.name, &a.id).cmp(&(
            &b.category,
            &b.entity_id,
            &b.section,
            &b.name,
            &b.id,
        ))
    });
    let total = rows.len();
    let mut items: Vec<_> = rows
        .into_iter()
        .skip(query.offset.unwrap_or(0))
        .take(query.limit.unwrap_or(100).clamp(1, 200))
        .collect();
    for row in &mut items {
        if row.image_path.is_some() {
            match checked_image(root, row) {
                Ok(path) => row.image_path = Some(path.to_string_lossy().into_owned()),
                Err(error) => {
                    row.image_path = None;
                    if row.status == "ready" {
                        row.status = "failed".into();
                        row.diagnostic = Some(error);
                    }
                }
            }
        }
    }
    Ok(AssetQueryResult {
        items,
        total,
        catalog_fingerprint: index.catalog_fingerprint,
        source_version: index.source_version,
        scanned_at: index.scanned_at,
        needs_scan: index.scanned_at == 0,
        warnings: index.warnings,
        facets,
        coverage: Some(coverage),
    })
}

fn resolve_index(
    mut index: AssetIndex,
    scopes: &[AssetScope],
    ids: &[String],
    lib: &Library,
) -> Result<AssetResolvedSelection, String> {
    validate_public_revision(&index)?;
    validate_scopes(scopes)?;
    if ids.len() > MAX_ITEMS {
        return Err("选择的图片过多".into());
    }
    enrich(&mut index.resources, lib);
    let known: HashSet<_> = index
        .resources
        .iter()
        .filter(|row| row.status != "retired")
        .map(|row| row.id.as_str())
        .collect();
    if ids.iter().any(|id| !known.contains(id.as_str())) {
        return Err("所选资源已变化，请重新扫描并选择".into());
    }
    let mut selected: BTreeSet<String> = ids.iter().cloned().collect();
    for scope in scopes {
        let queries = scope
            .queries
            .as_deref()
            .filter(|q| !q.is_empty())
            .unwrap_or(std::slice::from_ref(&scope.query));
        for row in &index.resources {
            if queries.iter().any(|q| matches_query(row, q)) {
                selected.insert(row.id.clone());
            }
        }
    }
    Ok(AssetResolvedSelection {
        ids: selected.into_iter().collect(),
        catalog_fingerprint: index.catalog_fingerprint,
    })
}

fn validate_scopes(scopes: &[AssetScope]) -> Result<(), String> {
    if scopes.len() > 100 {
        return Err("最多保存 100 个范围方案".into());
    }
    let mut seen = HashSet::new();
    for scope in scopes {
        if scope.id.is_empty()
            || scope.id.len() > 100
            || scope.name.trim().is_empty()
            || scope.name.len() > 256
            || !seen.insert(&scope.id)
        {
            return Err("范围方案名称或标识无效／重复".into());
        }
        validate_query(&scope.query)?;
        if let Some(queries) = &scope.queries {
            if queries.len() > 100 {
                return Err("单个方案最多包含 100 个范围".into());
            }
            for query in queries {
                validate_query(query)?;
            }
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn asset_workbench_query(
    query: Option<AssetQuery>,
    catalog_revision: Option<String>,
) -> Result<AssetQueryResult, String> {
    crate::resource_index::spawn_blocking(move || {
        let _pin = crate::resource_index::require_current(catalog_revision.as_deref())?;
        let root = root();
        query_index(
            load_index(&root)?,
            query.unwrap_or_default(),
            &load_library(),
            &root,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn asset_workbench_resolve(
    scopes: Option<Vec<AssetScope>>,
    ids: Option<Vec<String>>,
    catalog_revision: Option<String>,
) -> Result<AssetResolvedSelection, String> {
    crate::resource_index::spawn_blocking(move || {
        let _pin = crate::resource_index::require_current(catalog_revision.as_deref())?;
        resolve_index(
            load_index(&root())?,
            &scopes.unwrap_or_default(),
            &ids.unwrap_or_default(),
            &load_library(),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn asset_workbench_check(
    catalog_revision: Option<String>,
) -> Result<AssetWorkbenchCheck, String> {
    crate::resource_index::spawn_blocking(move || {
        let _pin = crate::resource_index::require_current(catalog_revision.as_deref())?;
        crate::auxiliary::workbench_check(&load_index(&root())?.catalog_fingerprint)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn asset_workbench_scopes(
    scopes: Option<Vec<AssetScope>>,
) -> Result<Vec<AssetScope>, String> {
    crate::resource_index::spawn_blocking(move || {
        static LOCK: Mutex<()> = Mutex::new(());
        let _guard = LOCK.lock().map_err(|_| "方案存储锁不可用")?;
        let path = root().join("workbench/scopes.json");
        if let Some(scopes) = scopes {
            save_scopes(&path, &scopes)?;
            return Ok(scopes);
        }
        if !path.exists() {
            return Ok(vec![]);
        }
        if fs::metadata(&path).map_err(|e| e.to_string())?.len() > MAX_SCOPE_BYTES as u64 {
            return Err("范围方案文件过大".into());
        }
        let result: Vec<AssetScope> =
            serde_json::from_slice(&fs::read(path).map_err(|e| e.to_string())?)
                .map_err(|e| e.to_string())?;
        validate_scopes(&result)?;
        Ok(result)
    })
    .await
    .map_err(|e| e.to_string())?
}

fn save_scopes(path: &Path, scopes: &[AssetScope]) -> Result<(), String> {
    validate_scopes(scopes)?;
    // 与原子写入使用同样的 pretty 编码量，不能保存成功后又被读取上限拒绝。
    if serde_json::to_vec_pretty(scopes)
        .map_err(|error| error.to_string())?
        .len()
        > MAX_SCOPE_BYTES
    {
        return Err("范围方案超过 2 MiB，请使用动态范围减少单张身份；原方案已保留。".into());
    }
    crate::portable_update::write_json(path, &scopes)
}

pub async fn export(
    app: &tauri::AppHandle,
    id: &str,
    args: Value,
    cancel: &AtomicBool,
) -> Result<Value, String> {
    let index = load_index(&root())?;
    validate_public_revision(&index)?;
    let ids: Vec<String> =
        serde_json::from_value(args["ids"].clone()).map_err(|_| "缺少导出资源")?;
    let fingerprint = args["catalogFingerprint"].as_str().ok_or("缺少资源快照")?;
    if fingerprint != index.catalog_fingerprint || ids.is_empty() {
        return Err("导出选择为空或来源已变化，请重新选择".into());
    }
    export::destination(args["destination"].as_str().ok_or("缺少导出目录")?)?;
    let mut selected = resolve_index(index.clone(), &[], &ids, &load_library())?;
    if args["includeAtlases"].as_bool().unwrap_or(false) {
        let mut additions = Vec::new();
        for row in &index.resources {
            if selected.ids.contains(&row.id) {
                if let Some(atlas) = &row.atlas_id {
                    additions.push(atlas.clone());
                }
            }
        }
        selected.ids.extend(additions);
        selected.ids.sort();
        selected.ids.dedup();
        selected = resolve_index(index.clone(), &[], &selected.ids, &load_library())?;
    }
    let pending = index.resources.iter().any(|row| {
        selected.ids.contains(&row.id)
            && (row.status != "ready" || checked_image(&root(), row).is_err())
    });
    let extraction = if pending {
        Some(crate::auxiliary::run(app,id,json!({"command":"extract-selection","catalogFingerprint":fingerprint,"ids":selected.ids}),cancel).await?)
    } else {
        None
    };
    if cancel.load(Ordering::Acquire) {
        return Err("导出已取消".into());
    }
    let mut index = load_index(&root())?;
    validate_public_revision(&index)?;
    if index.catalog_fingerprint != fingerprint {
        return Err("提取后来源已变化，未开始导出".into());
    }
    enrich(&mut index.resources, &load_library());
    let handle = app.clone();
    let task = id.to_string();
    let args = args.clone();
    let selected_ids = selected.ids;
    let flag = app
        .state::<crate::tasks::TaskManager>()
        .current()
        .ok_or("任务不存在")?
        .1;
    crate::resource_index::spawn_blocking(move || {
        export::run(
            &handle,
            &task,
            &args,
            index,
            &selected_ids,
            &flag,
            extraction,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
#[path = "../../../test/rust/asset_workbench/tests.rs"]
mod tests;
