//! 预设命令保持旧入口兼容，状态和应用事务由预设领域处理。
//! Modified by OpenAI - 2026-12-10。阻塞操作继承任务固定的公共资料修订。
use crate::management_types::*;
use crate::preset_domain::*;
use crate::*;

#[tauri::command(rename_all = "camelCase")]
pub(crate) fn preset_create(
    name: String,
    scope: String,
    selected: Vec<ResourceSlot>,
    state: tauri::State<AppState>,
) -> Result<GlobalPreset, String> {
    let _guard = state.mutation.lock().map_err(|_| "库写入锁已损坏")?;
    let mut lib = load_library();
    let game = PathBuf::from(&lib.settings.modimg_path);
    crate::directory_sync::synchronize(&mut lib, &vault_dir(), &game)?;
    let p = capture(&lib, scope, selected, name)?;
    store_capture(&mut lib, p, save_library)
}
/// 后台任务只观察一次，校验及取消检查完成后复用目录同步事务保存固定搭配。
pub(crate) fn create_task(
    name: String,
    scope: String,
    selected: Vec<ResourceSlot>,
    app: &tauri::AppHandle,
    task_id: &str,
) -> Result<GlobalPreset, String> {
    use tauri::Manager;
    let name = name_checked(name)?;
    if !matches!(scope.as_str(), "global" | "local") {
        return Err("预设范围无效".into());
    }
    if scope == "local" && selected.is_empty() {
        return Err("请选择预设槽位".into());
    }
    crate::tasks::checkpoint(app)?;
    let baseline = crate::directory_scan::read_library(app)?;
    let game = PathBuf::from(&baseline.settings.modimg_path);
    if baseline.settings.modimg_path.is_empty() || !game.is_dir() {
        return Err("请先连接有效游戏 Mod 目录".into());
    }
    let roots = crate::directory_scan::roots(&baseline);
    let mut cache = crate::directory_scan::cache(&roots);
    let started = std::time::Instant::now();
    let observation = crate::directory_observation::Observation::collect(
        &roots,
        &mut cache,
        None,
        &[game.clone()],
        false,
        || crate::tasks::checkpoint(app),
        |done, total| {
            app.state::<crate::tasks::TaskManager>().update(
                app,
                task_id,
                "scan",
                "正在校验当前搭配",
                done as f64,
                Some(total as f64),
            )
        },
    )?;
    // 冲突先于候选同步检查，失败不能生成半份预设或进入保存阶段。
    capture_observed(
        &baseline,
        scope.clone(),
        selected.clone(),
        name.clone(),
        observation.root(&game)?,
        || crate::tasks::checkpoint(app),
    )?;
    crate::tasks::checkpoint(app)?;
    let state = app.state::<AppState>();
    let _guard = state.mutation.lock().map_err(|_| "库写入锁已损坏")?;
    let mut lib = load_library();
    if !crate::directory_scan::can_commit(&baseline, &lib, &observation) {
        return Err("目录或资源库在捕获期间发生变化，请重试创建预设".into());
    }
    crate::tasks::commit_phase(app)?;
    app.state::<crate::tasks::TaskManager>().update(
        app,
        task_id,
        "commit",
        "正在同步候选并保存预设",
        0.,
        None,
    );
    let synchronized = crate::directory_sync::synchronize_observed(
        &mut lib,
        &vault_dir(),
        &game,
        &observation,
        save_library,
        || Ok(()),
    )?;
    if !synchronized.errors.is_empty() {
        return Err(synchronized.errors.join("\n"));
    }
    let current_game = crate::directory_observation::Observation {
        roots: std::collections::BTreeMap::from([(game.clone(), observation.root(&game)?.clone())]),
        ..Default::default()
    };
    if !current_game.stable() {
        return Err("游戏目录在保存前发生变化，请重新创建预设".into());
    }
    let preset = capture_observed(
        &lib,
        scope,
        selected,
        name,
        observation.root(&game)?,
        || Ok(()),
    )?;
    let preset = store_capture(&mut lib, preset, save_library)?;
    observation.trim_cache(&mut cache);
    if let Err(error) = cache.save(&crate::directory_scan::cache_path()) {
        write_log("warn", "preset.cache", &error, None);
    }
    write_log("info", "preset.create", "预设后台捕获完成", Some(&serde_json::json!({"elapsedMs": started.elapsed().as_millis(), "observation": observation.stats, "slots": preset.items.len()}).to_string()));
    Ok(preset)
}
#[tauri::command(rename_all = "camelCase")]
pub(crate) fn preset_save(
    name: String,
    state: tauri::State<AppState>,
) -> Result<GlobalPreset, String> {
    preset_create(name, "global".into(), vec![], state)
}
#[tauri::command(rename_all = "camelCase")]
pub(crate) async fn preset_detail(
    id: String,
    catalog_revision: Option<String>,
    state: tauri::State<'_, AppState>,
) -> Result<PresetPreview, String> {
    let mutation = state.mutation.clone();
    // 预设页可以在目录同步期间打开，读取时等待库锁不能阻塞窗口消息。
    crate::resource_index::spawn_blocking(move || {
        let _guard = mutation.lock().map_err(|_| "库写入锁已损坏")?;
        let _catalog = crate::resource_index::require_current(catalog_revision.as_deref())?;
        let lib = load_library();
        Ok(preview(&lib, find(&lib, &id)?))
    })
    .await
    .map_err(|error| format!("读取预设失败：{error}"))?
}
#[tauri::command(rename_all = "camelCase")]
pub(crate) fn preset_update(
    id: String,
    name: String,
    items: Vec<PresetItem>,
    state: tauri::State<AppState>,
) -> Result<GlobalPreset, String> {
    let _guard = state.mutation.lock().map_err(|_| "库写入锁已损坏")?;
    let mut lib = load_library();
    editable(find(&lib, &id)?)?;
    let p = lib
        .settings
        .presets
        .iter_mut()
        .find(|p| p.id == id)
        .unwrap();
    p.name = name_checked(name)?;
    let mut seen = HashSet::new();
    if items.iter().any(|i| !seen.insert(i.canonical.clone())) {
        return Err("预设存在重复槽位".into());
    }
    p.items = items;
    let result = p.clone();
    save_library(&lib)?;
    Ok(result)
}
#[tauri::command(rename_all = "camelCase")]
pub(crate) fn preset_copy(
    id: String,
    state: tauri::State<AppState>,
) -> Result<GlobalPreset, String> {
    let _guard = state.mutation.lock().map_err(|_| "库写入锁已损坏")?;
    let mut lib = load_library();
    let mut p = find(&lib, &id)?.clone();
    p.id = uuid::Uuid::new_v4().to_string();
    p.name = format!("{} 副本", p.name);
    p.locked = false;
    lib.settings.presets.push(p.clone());
    save_library(&lib)?;
    Ok(p)
}
#[tauri::command(rename_all = "camelCase")]
pub(crate) fn preset_lock(
    id: String,
    locked: bool,
    state: tauri::State<AppState>,
) -> Result<(), String> {
    let _guard = state.mutation.lock().map_err(|_| "库写入锁已损坏")?;
    let mut lib = load_library();
    find(&lib, &id)?;
    lib.settings
        .presets
        .iter_mut()
        .find(|p| p.id == id)
        .unwrap()
        .locked = locked;
    save_library(&lib)
}
#[tauri::command(rename_all = "camelCase")]
pub(crate) fn preset_delete(id: String, state: tauri::State<AppState>) -> Result<(), String> {
    let _guard = state.mutation.lock().map_err(|_| "库写入锁已损坏")?;
    let mut lib = load_library();
    editable(find(&lib, &id)?)?;
    lib.settings.presets.retain(|p| p.id != id);
    save_library(&lib)
}
#[tauri::command(rename_all = "camelCase")]
pub(crate) fn preset_apply(
    id: String,
    catalog_revision: Option<String>,
    state: tauri::State<AppState>,
) -> Result<(), String> {
    let _guard = state.mutation.lock().map_err(|_| "库写入锁已损坏")?;
    let _catalog = crate::resource_index::require_current(catalog_revision.as_deref())?;
    let mut lib = load_library();
    let p = find(&lib, &id)?.clone();
    apply(&mut lib, &p)
}
#[tauri::command(rename_all = "camelCase")]
pub(crate) fn preset_restore_all(state: tauri::State<AppState>) -> Result<(), String> {
    let _guard = state.mutation.lock().map_err(|_| "库写入锁已损坏")?;
    let mut lib = load_library();
    apply(
        &mut lib,
        &GlobalPreset {
            scope: "global".into(),
            ..Default::default()
        },
    )
}
