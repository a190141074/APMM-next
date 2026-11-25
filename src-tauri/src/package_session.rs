//! 将已经解密并验证的队列载荷保存为会话副本；不保存密码，也不信任会话中的任意文件路径。
use super::*;

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SavedFile { id: String, meta: PackageFileMeta, payload: String }
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SavedQueue { id: String, files: Vec<SavedFile>, application_states: Vec<PackageApplicationState> }

pub(crate) fn save_queue(id: &str, directory: &Path, state: &Arc<Mutex<Option<PackageImportQueue>>>) -> Result<(), String> {
    let slot = state.lock().map_err(|_| "导入队列锁已损坏")?;
    let queue = slot.as_ref().filter(|q| q.id == id).ok_or("导入队列不存在")?;
    let payload = directory.join("payload");
    crate::import_sessions::regular(&payload)?; ensure_dir(&payload).map_err(|e| e.to_string())?;
    let mut files = Vec::new();
    for (index, file) in queue.files.iter().enumerate() {
        let name = format!("{index:05}.png");
        let target = payload.join(&name);
        if target.exists() { return Err("会话载荷已存在，拒绝覆盖".into()); }
        if let Some(source) = &file.staged_path { crate::staging::copy_new(source, &target)?; }
        else {
            let mut output = fs::OpenOptions::new().write(true).create_new(true).open(&target).map_err(|e| e.to_string())?;
            output.write_all(&file.bytes).and_then(|_| output.sync_all()).map_err(|e| e.to_string())?;
        }
        if sha256_file(&target)? != file.meta.hash.to_ascii_lowercase() { return Err("会话载荷校验失败，原队列仍可继续".into()); }
        let mut meta = file.meta.clone(); meta.preview_url = None;
        files.push(SavedFile { id: file.id.clone(), meta, payload: name });
    }
    crate::portable_update::write_json(&directory.join("queue.json"), &SavedQueue { id: id.into(), files, application_states: queue.application_states.clone() })
}

pub(crate) fn restore_queue(id: &str, directory: &Path, state: &Arc<Mutex<Option<PackageImportQueue>>>) -> Result<(), String> {
    crate::import_sessions::regular(directory)?;
    let path = directory.join("queue.json"); crate::import_sessions::regular(&path)?;
    if fs::metadata(&path).map_err(|e| e.to_string())?.len() > 16 * 1024 * 1024 { return Err("会话队列记录过大".into()); }
    let saved: SavedQueue = serde_json::from_slice(&fs::read(path).map_err(|e| e.to_string())?).map_err(|_| "会话队列损坏")?;
    if saved.id != id || saved.files.len() > PACKAGE_MAX_FILES { return Err("会话队列身份或体量无效".into()); }
    let mut files = Vec::new();
    let mut total_bytes = 0u64;
    for (index, file) in saved.files.into_iter().enumerate() {
        if file.payload != format!("{index:05}.png") || file.id != format!("{id}:{index}") { return Err("会话载荷身份无效".into()); }
        let path = directory.join("payload").join(&file.payload); crate::import_sessions::regular(&path)?;
        total_bytes = total_bytes.checked_add(fs::metadata(&path).map_err(|e| e.to_string())?.len()).ok_or("会话载荷体积超限")?;
        if total_bytes > PACKAGE_MAX_BYTES as u64 { return Err("会话载荷体积超限".into()); }
        if !path.is_file() || sha256_file(&path)? != file.meta.hash.to_ascii_lowercase() { return Err("会话载荷缺失或发生变化，请重新打开原包".into()); }
        crate::image_import::validate_png(&path)?;
        files.push(QueuedPackageFile { id: file.id, meta: file.meta, bytes: Vec::new(), staged_path: Some(path) });
    }
    let mut slot = state.lock().map_err(|_| "导入队列锁已损坏")?;
    if slot.as_ref().is_some_and(|q| q.id != id) { return Err("请先关闭正在处理的另一个导入队列".into()); }
    *slot = Some(PackageImportQueue { id: saved.id, files, application_states: saved.application_states }); Ok(())
}
#[cfg(test)]
pub(crate) fn test_session_queue(state:&Arc<Mutex<Option<PackageImportQueue>>>,path:&Path)->Result<(),String>{
    let id=new_queue_id();let bytes=fs::read(path).map_err(|e|e.to_string())?;
    let meta:PackageFileMeta=serde_json::from_value(serde_json::json!({"category":"heroes","entityId":"cursor","sectionKey":"cursor","canonical":"cursor_up","hash":sha256_bytes(&bytes),"ext":".png","sourceName":"cursor_up.png","wasEnabled":false})).map_err(|e|e.to_string())?;
    *state.lock().unwrap()=Some(PackageImportQueue{id:id.clone(),files:vec![QueuedPackageFile{id:format!("{id}:0"),meta,bytes,staged_path:None}],application_states:Vec::new()});Ok(())
}
#[cfg(test)]
pub(crate) fn test_queue_identity(state:&Arc<Mutex<Option<PackageImportQueue>>>)->String{state.lock().unwrap().as_ref().unwrap().id.clone()}
