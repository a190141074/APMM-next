//! 将已经解密并验证的队列载荷保存为会话副本；不保存密码，也不信任会话中的任意文件路径。
//! Modified by OpenAI - 2026-12-10。恢复队列保留原分析资料修订。
// 修改记录：2026-11-27，旧会话恢复也必须持有可信进程内队列。
use super::*;

const MAX_QUEUE_BYTES: usize = 16 * 1024 * 1024;

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct SavedFile {
    id: String,
    pub(super) meta: PackageFileMeta,
    payload: String,
}
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct SavedQueue {
    id: String,
    #[serde(default)]
    catalog_revision: Option<String>,
    files: Vec<SavedFile>,
    application_states: Vec<PackageApplicationState>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    sources: Vec<super::session_sources::QueueSource>,
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    publications: publication_metadata::Publications,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    attachments: Vec<attachments::PackageAttachment>,
}

fn prepare_queue(queue: &PackageImportQueue) -> Result<(SavedQueue, Vec<u8>), String> {
    let images = publication_metadata::images(queue.files.iter().map(|file| &file.meta))?;
    if queue.files.len().saturating_add(images.len()) > PACKAGE_MAX_FILES {
        return Err("会话资源与附件数量超限".into());
    }
    let mut total = images.values().map(|image| image.bytes).sum::<u64>();
    for file in &queue.files {
        let size = if let Some(path) = &file.staged_path {
            fs::metadata(path).map_err(|e| e.to_string())?.len()
        } else {
            file.bytes.len() as u64
        };
        total = total.checked_add(size).ok_or("会话载荷体积超限")?;
        if total > PACKAGE_MAX_BYTES as u64 {
            return Err("会话资源与附件体积超限".into());
        }
    }
    let mut files: Vec<_> = queue
        .files
        .iter()
        .enumerate()
        .map(|(index, file)| {
            let mut meta = file.meta.clone();
            meta.preview_url = None;
            SavedFile {
                id: file.id.clone(),
                meta,
                payload: format!("{index:05}.png"),
            }
        })
        .collect();
    let publications = publication_metadata::compact(files.iter_mut().map(|file| &mut file.meta))?;
    let saved = SavedQueue {
        id: queue.id.clone(),
        catalog_revision: Some(queue.catalog_revision.clone()),
        files,
        application_states: queue.application_states.clone(),
        sources: queue.sources.clone(),
        publications,
        attachments: images
            .into_iter()
            .map(|(hash, image)| attachments::PackageAttachment {
                path: attachments::attachment_path(&hash),
                sha256: hash,
                bytes: image.bytes,
            })
            .collect(),
    };
    let bytes = serde_json::to_vec_pretty(&saved).map_err(|e| e.to_string())?;
    if bytes.len() > MAX_QUEUE_BYTES {
        return Err("会话队列记录超过 16 MiB，原队列仍可继续".into());
    }
    Ok((saved, bytes))
}

pub(crate) fn save_queue(
    id: &str,
    directory: &Path,
    state: &Arc<Mutex<Option<PackageImportQueue>>>,
) -> Result<(), String> {
    let slot = state.lock().map_err(|_| "导入队列锁已损坏")?;
    let queue = slot
        .as_ref()
        .filter(|q| q.id == id)
        .ok_or("导入队列不存在")?;
    // 先做完整元数据容量检查，避免写出恢复端必然拒绝的会话。
    let (saved, _) = prepare_queue(queue)?;
    let images = publication_metadata::images(queue.files.iter().map(|file| &file.meta))?;
    let payload = directory.join("payload");
    crate::import_sessions::regular(&payload)?;
    ensure_dir(&payload).map_err(|e| e.to_string())?;
    for (index, file) in queue.files.iter().enumerate() {
        let target = payload.join(&saved.files[index].payload);
        if target.exists() {
            return Err("会话载荷已存在，拒绝覆盖".into());
        }
        if let Some(source) = &file.staged_path {
            crate::staging::copy_new(source, &target)?;
        } else {
            write_new(&target, &file.bytes)?;
        }
        if sha256_file(&target)? != file.meta.hash.to_ascii_lowercase() {
            return Err("会话载荷校验失败，原队列仍可继续".into());
        }
    }
    let image_dir = directory.join("attachments");
    crate::import_sessions::regular(&image_dir)?;
    if !saved.attachments.is_empty() {
        ensure_dir(&image_dir).map_err(|e| e.to_string())?;
    }
    for attachment in &saved.attachments {
        let image = images.get(&attachment.sha256).ok_or("会话图片清单无效")?;
        write_new(
            &directory.join(&attachment.path),
            &crate::publication::read_image(image)?,
        )?;
    }
    crate::portable_update::write_json(&directory.join("queue.json"), &saved)
}

fn write_new(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let mut output = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .map_err(|e| e.to_string())?;
    output
        .write_all(bytes)
        .and_then(|_| output.sync_all())
        .map_err(|e| e.to_string())
}

pub(crate) fn restore_queue(
    id: &str,
    directory: &Path,
    state: &Arc<Mutex<Option<PackageImportQueue>>>,
) -> Result<(), String> {
    let saved = read_saved(id, directory)?;
    for source in &saved.sources {
        source.validate()?;
    }
    if !authenticated(id, directory, state)? {
        return Err(if saved.sources.is_empty() {
            "旧会话缺少原包来源身份，请重新打开原包创建会话；已有候选会保留".into()
        } else {
            "请重新输入原包密码并校验来源后继续".into()
        });
    }
    restore_saved(saved, directory, state)
}

fn read_saved(id: &str, directory: &Path) -> Result<SavedQueue, String> {
    crate::import_sessions::regular(directory)?;
    let path = directory.join("queue.json");
    crate::import_sessions::regular(&path)?;
    let mut bytes = Vec::new();
    fs::File::open(path)
        .map_err(|e| e.to_string())?
        .take(MAX_QUEUE_BYTES as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|e| e.to_string())?;
    if bytes.len() > MAX_QUEUE_BYTES {
        return Err("会话队列记录过大".into());
    }
    let mut saved: SavedQueue = serde_json::from_slice(&bytes).map_err(|_| "会话队列损坏")?;
    if saved.id != id
        || saved.files.len().saturating_add(saved.attachments.len()) > PACKAGE_MAX_FILES
    {
        return Err("会话队列身份或体量无效".into());
    }
    publication_metadata::hydrate(
        saved.files.iter_mut().map(|file| &mut file.meta),
        &saved.publications,
    )?;
    attachments::validate_list(
        saved.files.iter().map(|file| &file.meta),
        &saved.attachments,
    )?;
    let mut next = 0usize;
    for source in &saved.sources {
        if source.first_item != next {
            return Err("原包来源条目范围无效".into());
        }
        next = next
            .checked_add(source.item_count)
            .ok_or("原包来源条目范围无效")?;
    }
    if !saved.sources.is_empty() && next != saved.files.len() {
        return Err("原包来源条目不完整".into());
    }
    Ok(saved)
}

/// 只有仍持有同一来源的进程内队列才已通过认证；磁盘记录不能自行声明已认证。
pub(crate) fn authenticated(
    id: &str,
    directory: &Path,
    state: &Arc<Mutex<Option<PackageImportQueue>>>,
) -> Result<bool, String> {
    let saved = read_saved(id, directory)?;
    let slot = state.lock().map_err(|_| "导入队列锁已损坏")?;
    Ok(slot
        .as_ref()
        .is_some_and(|queue| queue.id == id && queue.sources == saved.sources))
}

pub(crate) fn sources(id: &str, directory: &Path) -> Result<Vec<String>, String> {
    let saved = read_saved(id, directory)?;
    if saved.sources.is_empty() {
        return Err("旧会话缺少原包来源身份，请重新打开原包创建会话；已有候选会保留".into());
    }
    Ok(saved
        .sources
        .iter()
        .map(|source| source.path.clone())
        .collect())
}

/// 密码只用于本次原包解密；全部来源和载荷验证完成后才发布可提交的内存队列。
pub(crate) fn unlock(
    id: &str,
    directory: &Path,
    state: &Arc<Mutex<Option<PackageImportQueue>>>,
    passwords: &HashMap<String, String>,
) -> Result<(), String> {
    let saved = read_saved(id, directory)?;
    let catalog_revision = saved
        .catalog_revision
        .clone()
        .unwrap_or_else(|| crate::resource_index::current().revision.clone());
    // 原包的即时认证也使用原分析规则，不能等载荷恢复时才固定资料。
    let _catalog = crate::resource_index::pin_revision(&catalog_revision)?;
    if saved.sources.is_empty() {
        return Err("会话缺少可验证的原包来源，请重新创建".into());
    }
    for source in &saved.sources {
        let password = passwords.get(&source.path).ok_or("请提供每个原包的密码")?;
        source.verify(password, &saved.files)?;
    }
    restore_saved(saved, directory, state)
}

fn restore_saved(
    saved: SavedQueue,
    directory: &Path,
    state: &Arc<Mutex<Option<PackageImportQueue>>>,
) -> Result<(), String> {
    let catalog_revision = saved
        .catalog_revision
        .clone()
        .unwrap_or_else(|| crate::resource_index::current().revision.clone());
    let _catalog = crate::resource_index::pin_revision(&catalog_revision)?;
    let id = saved.id.clone();
    let images = publication_metadata::images(saved.files.iter().map(|file| &file.meta))?;
    let mut total_bytes = images.values().map(|image| image.bytes).sum::<u64>();
    let mut files = Vec::new();
    for (index, file) in saved.files.into_iter().enumerate() {
        if file.payload != format!("{index:05}.png") || file.id != format!("{id}:{index}") {
            return Err("会话载荷身份无效".into());
        }
        let path = directory.join("payload").join(&file.payload);
        crate::import_sessions::regular(&path)?;
        total_bytes = total_bytes
            .checked_add(fs::metadata(&path).map_err(|e| e.to_string())?.len())
            .ok_or("会话载荷体积超限")?;
        if total_bytes > PACKAGE_MAX_BYTES as u64 {
            return Err("会话资源与附件体积超限".into());
        }
        if !path.is_file() || sha256_file(&path)? != file.meta.hash.to_ascii_lowercase() {
            return Err("会话载荷缺失或发生变化，请重新打开原包".into());
        }
        crate::image_import::validate_png(&path)?;
        files.push(QueuedPackageFile {
            id: file.id,
            meta: file.meta,
            bytes: Vec::new(),
            staged_path: Some(path),
        });
    }
    // 只读取明确列出的附件路径，恢复端也重新验证图片，不能依赖全局缓存仍存在。
    crate::import_sessions::regular(&directory.join("attachments"))?;
    for attachment in &saved.attachments {
        let image = images.get(&attachment.sha256).ok_or("会话图片清单无效")?;
        let path = directory.join(&attachment.path);
        crate::import_sessions::regular(&path)?;
        if fs::metadata(&path).map_err(|_| "会话图片缺失")?.len() != image.bytes {
            return Err("会话图片大小不符".into());
        }
        let bytes =
            attachments::read_image(fs::File::open(path).map_err(|e| e.to_string())?, image)?;
        crate::publication::put_image(&bytes, &image.name)?;
    }
    let mut slot = state.lock().map_err(|_| "导入队列锁已损坏")?;
    if slot.as_ref().is_some_and(|q| q.id != id) {
        return Err("请先关闭正在处理的另一个导入队列".into());
    }
    *slot = Some(PackageImportQueue {
        id: saved.id,
        catalog_revision,
        files,
        application_states: saved.application_states,
        sources: saved.sources,
    });
    Ok(())
}
#[cfg(test)]
#[path = "../../test/rust/package_session/tests.rs"]
mod tests;
#[cfg(test)]
pub(crate) fn test_session_queue(
    state: &Arc<Mutex<Option<PackageImportQueue>>>,
    path: &Path,
) -> Result<(), String> {
    let id = new_queue_id();
    let bytes = fs::read(path).map_err(|e| e.to_string())?;
    let meta:PackageFileMeta=serde_json::from_value(serde_json::json!({"category":"heroes","entityId":"cursor","sectionKey":"cursor","canonical":"cursor_up","hash":sha256_bytes(&bytes),"ext":".png","sourceName":"cursor_up.png","wasEnabled":false})).map_err(|e|e.to_string())?;
    *state.lock().unwrap() = Some(PackageImportQueue {
        id: id.clone(),
        catalog_revision: crate::resource_index::current().revision.clone(),
        files: vec![QueuedPackageFile {
            id: format!("{id}:0"),
            meta,
            bytes,
            staged_path: None,
        }],
        application_states: Vec::new(),
        sources: Vec::new(),
    });
    Ok(())
}
#[cfg(test)]
pub(crate) fn test_queue_identity(state: &Arc<Mutex<Option<PackageImportQueue>>>) -> String {
    state.lock().unwrap().as_ref().unwrap().id.clone()
}
