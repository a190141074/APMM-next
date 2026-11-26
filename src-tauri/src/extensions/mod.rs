//! 在统一的写入锁内处理小型插件清单生命周期和插件设置。
mod manifest;
mod store;
mod types;

use std::path::Path;
use std::sync::Mutex;
use store::{ExtensionStore, Settings};
use types::{ExtensionManifest, ExtensionSettingValue};

static STORE_LOCK: Mutex<()> = Mutex::new(());

async fn with_store<T: Send + 'static>(
    operation: impl FnOnce(ExtensionStore) -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let _guard = STORE_LOCK.lock().map_err(|_| "插件存储暂不可用")?;
        operation(ExtensionStore::new(
            crate::data_dir().join("auxiliary/extensions"),
        ))
    })
    .await
    .map_err(|error| format!("插件后台工作失败：{error}"))?
}

#[tauri::command]
pub(crate) async fn extension_list() -> Result<Vec<ExtensionManifest>, String> {
    with_store(|store| store.list()).await
}

#[tauri::command]
pub(crate) async fn extension_install(path: String) -> Result<ExtensionManifest, String> {
    with_store(move |store| store.install(Path::new(&path))).await
}

#[tauri::command]
pub(crate) async fn extension_uninstall(id: String) -> Result<(), String> {
    with_store(move |store| store.uninstall(&id)).await
}

#[tauri::command]
pub(crate) async fn extension_settings(id: String) -> Result<Settings, String> {
    with_store(move |store| store.settings(&id)).await
}

#[tauri::command]
pub(crate) async fn extension_save_setting(
    id: String,
    key: String,
    value: ExtensionSettingValue,
) -> Result<Settings, String> {
    with_store(move |store| store.save_setting(&id, &key, value)).await
}

#[cfg(test)]
#[path = "../../../test/rust/extensions/tests.rs"]
mod tests;
