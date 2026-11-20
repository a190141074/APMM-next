//! 从已签名的可选预览插件只读获取官方场景；不启动提取工具或复制素材。
use crate::ui_preview_plugin as plugin;
use serde_json::{json, Value};

/// 读取插件声明的一个官方场景，不暴露安装目录。
#[tauri::command]
pub async fn ui_scene_read(scene_id: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let installed = plugin::installed()?;
        let scene = plugin::read_scene(&installed, &scene_id)?;
        Ok(json!({"scene":scene,"pluginInstallId":installed.install_id}))
    })
    .await
    .map_err(|error| error.to_string())?
}

/// 返回已安装插件内的官方页面身份，供宿主按需准备预览。
#[tauri::command]
pub async fn ui_scene_list() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let installed = plugin::installed()?;
        let index = plugin::read_index(&installed)?;
        let mut scenes = Vec::new();
        for row in index["scenes"].as_array().into_iter().flatten().filter(|row| row["kind"] == "official") {
            let id = row["id"].as_str().ok_or("插件场景缺少标识")?;
            let scene = plugin::read_scene(&installed, id)?;
            scenes.push(json!({"id":id,"name":scene["name"],"page":row["page"],"completeness":scene["completeness"],"modBindingsVersion":scene["mod_bindings_version"]}));
        }
        Ok(json!({"scenes":scenes}))
    }).await.map_err(|error| error.to_string())?
}
