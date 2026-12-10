//! 通过已安装的静态插件和只读来源准备 Mod 预览，不触碰游戏资源。
//! Modified by OpenAI - 2026-12-10。阻塞操作继承任务固定的公共资料修订。
use crate::mod_preview_inventory::{inventory, supported};
use crate::*;
use crate::{
    mod_preview_cache as cache, mod_preview_matching as matching,
    mod_preview_resources as resources, mod_preview_snapshot as disk, ui_preview_plugin as plugin,
};
use serde_json::{json, Value};
use tauri::Manager;

pub(crate) fn root() -> PathBuf {
    data_dir().join("assets/mod-previews")
}

fn targets() -> Result<Value, String> {
    let installed = plugin::installed()?;
    serde_json::from_slice(&plugin::read_package_file(
        &installed,
        "indexes/ui-preview-targets.json",
    )?)
    .map_err(|error| error.to_string())
}

/// 获取已安装插件的页面目录和本机可选来源；缺少游戏目录仍可查看原版。
#[tauri::command]
pub async fn mod_preview_catalog() -> Result<Value, String> {
    crate::resource_index::spawn_blocking(|| {
        let (lib, _) = resources::read_library(&data_dir().join("library.json"))?;
        let mut catalog = targets()?;
        let dir = Path::new(&lib.settings.modimg_path);
        let declared = supported(&catalog, None);
        let available = !lib.settings.modimg_path.trim().is_empty() && dir.is_dir();
        let (index, unknown) = if available {
            disk::index(dir, |name| matching::identify(name, &declared))?
        } else {
            Default::default()
        };
        catalog["modCandidates"] = json!(crate::mod_preview_source::candidates(&lib, &catalog));
        catalog["inventory"] = json!(inventory(&index, &unknown, None, &[], &catalog));
        catalog["client"] = json!(lib
            .settings
            .plugin_platform
            .as_deref()
            .unwrap_or(PLUGIN_DEFAULT_PLATFORM));
        catalog["directoryAvailable"] = json!(available);
        Ok(catalog)
    })
    .await
    .map_err(|error| error.to_string())?
}

/// 在后台队列准备固定的只读快照；官方二进制继续由签名插件提供。
pub async fn prepare(
    app: &tauri::AppHandle,
    args: Value,
    cancel: &AtomicBool,
) -> Result<Value, String> {
    if cancel.load(Ordering::Acquire) {
        return Err("预览已取消".into());
    }
    let handle = app.clone();
    let flag = app
        .state::<tasks::TaskManager>()
        .current()
        .ok_or("预览任务不存在")?
        .1;
    crate::resource_index::spawn_blocking(move || {
        let installed = plugin::installed()?;
        let scene_id = args["sceneId"].as_str().ok_or("缺少场景标识")?;
        let scene = plugin::read_scene(&installed, scene_id)?;
        let state = handle.state::<AppState>();
        let _guard = state.mutation.lock().map_err(|_| "应用协调锁不可用")?;
        let source = crate::mod_preview_source::parse(&args["source"])?;
        crate::mod_preview_session::prepare_source_at(
            &scene,
            &installed.root,
            &data_dir().join("library.json"),
            &targets()?,
            &root(),
            &flag,
            &source,
        )
    })
    .await
    .map_err(|error| error.to_string())?
}

/// 恢复会话只返回元数据；图片通过受限预览协议读取。
#[tauri::command]
pub async fn mod_preview_read(session_id: String) -> Result<Value, String> {
    crate::resource_index::spawn_blocking(move || {
        let mut loaded = cache::read(&root(), &session_id)?;
        loaded
            .as_object_mut()
            .ok_or("预览快照无效")?
            .remove("basePath");
        Ok(loaded)
    })
    .await
    .map_err(|error| error.to_string())?
}

/// 用户明确导出时才组装独立离线包，保留完整目录和来源检查。
pub async fn export_snapshots(
    app: &tauri::AppHandle,
    args: Value,
    cancel: &AtomicBool,
) -> Result<Value, String> {
    let ids: Vec<String> =
        serde_json::from_value(args["sessionIds"].clone()).map_err(|error| error.to_string())?;
    if cancel.load(Ordering::Acquire) {
        return Err("离线导出已取消".into());
    }
    let flag = app
        .state::<tasks::TaskManager>()
        .current()
        .ok_or("离线导出任务不存在")?
        .1;
    crate::resource_index::spawn_blocking(move || {
        crate::mod_preview_bundle::export_complete(
            &root(),
            &data_dir().join("assets/mod-preview-exports"),
            &ids,
            &flag,
        )
    })
    .await
    .map_err(|error| error.to_string())?
}
