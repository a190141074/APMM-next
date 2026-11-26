//! 回收凭据绑定当前数据根、Vault、记录目录与实际文件身份，损坏时只保留材料。
use super::*;
use std::path::Component;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub(super) struct Evidence {
    pub identity: String,
    pub hash: String,
}
#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Intent {
    pub schema: u32,
    pub id: String,
    pub data: PathBuf,
    pub data_identity: String,
    pub vault: PathBuf,
    pub vault_identity: String,
    pub directory_identity: String,
    pub slot: ResourceSlot,
    pub candidate: FileEntry,
    pub position: usize,
    pub was_active: bool,
    pub bindings: Vec<(String, crate::management_types::ExternalBinding)>,
    pub references: Vec<ResourceSlot>,
    pub relative: PathBuf,
    pub source: Evidence,
    pub parent_identity: String,
    pub payload: Evidence,
    pub before_library: String,
    pub after_library: String,
    pub created_at: u64,
    pub retry_until: u64,
    pub bytes: u64,
}
#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Progress {
    pub status: String,
    pub error: Option<String>,
    pub restore_before: Option<String>,
    pub restore_after: Option<String>,
    pub restore_created: Option<Evidence>,
    #[serde(default)]
    pub restore_target: Option<Evidence>,
    #[serde(default)]
    pub restore_existing: bool,
}
pub(super) fn regular(path: &Path) -> Result<(), String> {
    for ancestor in path.ancestors() {
        match fs::symlink_metadata(ancestor) {
            Ok(meta) => {
                let mut linked = meta.file_type().is_symlink();
                #[cfg(windows)]
                {
                    use std::os::windows::fs::MetadataExt;
                    linked |= meta.file_attributes() & 0x400 != 0;
                }
                if linked {
                    return Err(format!(
                        "回收路径包含链接，已保留材料：{}",
                        ancestor.display()
                    ));
                }
            }
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(format!("{}：{e}", ancestor.display())),
        }
    }
    Ok(())
}
pub(super) fn identity(path: &Path) -> Result<String, String> {
    regular(path)?;
    #[cfg(windows)]
    {
        use std::os::windows::{fs::OpenOptionsExt, io::AsRawHandle};
        use windows::Win32::{
            Foundation::HANDLE,
            Storage::FileSystem::{GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION},
        };
        let file = fs::OpenOptions::new()
            .read(true)
            .custom_flags(0x02000000)
            .open(path)
            .map_err(|e| format!("{}：{e}", path.display()))?;
        let mut info = BY_HANDLE_FILE_INFORMATION::default();
        unsafe { GetFileInformationByHandle(HANDLE(file.as_raw_handle()), &mut info) }
            .map_err(|e| e.to_string())?;
        Ok(format!(
            "{}:{}:{}",
            info.dwVolumeSerialNumber, info.nFileIndexHigh, info.nFileIndexLow
        ))
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let m = fs::metadata(path).map_err(|e| e.to_string())?;
        Ok(format!("{}:{}", m.dev(), m.ino()))
    }
    #[cfg(not(any(windows, unix)))]
    {
        Err("当前平台无法核验回收文件身份".into())
    }
}
pub(super) fn evidence(path: &Path) -> Result<Option<Evidence>, String> {
    regular(path)?;
    let meta = match fs::symlink_metadata(path) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(format!("{}：{e}", path.display())),
    };
    if !meta.is_file() {
        return Err(format!("回收对象不是普通文件：{}", path.display()));
    }
    let before = identity(path)?;
    let hash = sha256_file(path)?;
    if before != identity(path)? {
        return Err(format!("校验时文件已被替换：{}", path.display()));
    }
    Ok(Some(Evidence {
        identity: before,
        hash,
    }))
}
pub(super) fn require(path: &Path, expected: &Evidence) -> Result<(), String> {
    if evidence(path)?.as_ref() != Some(expected) {
        return Err(format!("文件身份或摘要变化，拒绝重试：{}", path.display()));
    }
    Ok(())
}
pub(super) fn relative(path: &Path) -> Result<(), String> {
    if path.as_os_str().is_empty()
        || path
            .components()
            .any(|c| !matches!(c, Component::Normal(_)))
        || path.to_string_lossy().contains(':')
    {
        return Err("回收记录包含无效相对路径".into());
    }
    Ok(())
}
pub(super) fn directory(data: &Path, id: &str) -> Result<PathBuf, String> {
    if uuid::Uuid::parse_str(id)
        .ok()
        .map(|u| u.to_string())
        .as_deref()
        != Some(id)
    {
        return Err("回收记录编号无效".into());
    }
    Ok(data.join("recycle-bin").join(id))
}
pub(super) fn quarantine(intent: &Intent) -> PathBuf {
    intent
        .vault
        .join(&intent.relative)
        .parent()
        .unwrap()
        .join(format!(".apmm-trash-{}.payload", intent.id))
}
pub(super) fn restore_stage(intent: &Intent) -> PathBuf {
    intent
        .vault
        .join(&intent.relative)
        .parent()
        .unwrap()
        .join(format!(".apmm-restore-{}.payload", intent.id))
}
pub(super) fn payload(data: &Path, id: &str) -> Result<PathBuf, String> {
    Ok(directory(data, id)?.join("payload.bin"))
}
pub(super) fn write_json(path: &Path, value: &impl Serialize, create: bool) -> Result<(), String> {
    regular(path)?;
    if create && path.exists() {
        return Err("回收凭据已存在，拒绝覆盖".into());
    }
    let temp = path.with_extension(format!("{}.pending", uuid::Uuid::new_v4()));
    regular(&temp)?;
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&temp)
        .map_err(|e| e.to_string())?;
    file.write_all(&serde_json::to_vec_pretty(value).map_err(|e| e.to_string())?)
        .and_then(|_| file.sync_all())
        .map_err(|e| e.to_string())?;
    drop(file);
    fs::rename(&temp, path).map_err(|e| e.to_string())
}
pub(super) fn read_json<T: serde::de::DeserializeOwned>(path: &Path) -> Result<T, String> {
    regular(path)?;
    let meta = fs::metadata(path).map_err(|e| format!("{}：{e}", path.display()))?;
    if !meta.is_file() || meta.len() > 8 * 1024 * 1024 {
        return Err("回收凭据缺失或过大，已保留材料".into());
    }
    serde_json::from_slice(&fs::read(path).map_err(|e| e.to_string())?)
        .map_err(|e| format!("回收凭据损坏，已保留材料：{e}"))
}
pub(super) fn save(data: &Path, id: &str, state: &Progress) -> Result<(), String> {
    write_json(&directory(data, id)?.join("state.json"), state, false)
}
pub(super) fn load(data: &Path, vault: &Path, id: &str) -> Result<(Intent, Progress), String> {
    regular(data)?;
    regular(vault)?;
    let dir = directory(data, id)?;
    regular(&dir)?;
    let intent: Intent = read_json(&dir.join("intent.json"))?;
    if intent.schema != 1
        || intent.id != id
        || intent.data != data.canonicalize().map_err(|e| e.to_string())?
        || intent.vault != vault.canonicalize().map_err(|e| e.to_string())?
        || identity(data)? != intent.data_identity
        || identity(vault)? != intent.vault_identity
        || identity(&dir)? != intent.directory_identity
    {
        return Err("回收原根或记录目录身份已变化，拒绝重试".into());
    }
    relative(&intent.relative)?;
    if vault_path(&intent.vault, &intent.candidate) != intent.vault.join(&intent.relative)
        || intent.candidate.hash != intent.source.hash
    {
        return Err("回收来源与候选记录不符".into());
    }
    let state = match read_json(&dir.join("state.json")) {
        Ok(value) => value,
        Err(_) if !dir.join("state.json").exists() => Progress {
            status: "prepared".into(),
            ..Default::default()
        },
        Err(error) => return Err(error),
    };
    Ok((intent, state))
}
pub(super) fn move_new(from: &Path, to: &Path) -> Result<(), String> {
    regular(from)?;
    regular(to)?;
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        let from = from
            .as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect::<Vec<_>>();
        let to = to
            .as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect::<Vec<_>>();
        unsafe {
            windows::Win32::Storage::FileSystem::MoveFileW(
                windows_core::PCWSTR(from.as_ptr()),
                windows_core::PCWSTR(to.as_ptr()),
            )
        }
        .map_err(|e| e.to_string())
    }
    #[cfg(not(windows))]
    {
        fs::hard_link(from, to)
            .and_then(|_| fs::remove_file(from))
            .map_err(|e| e.to_string())
    }
}
pub(super) fn token(lib: &Library) -> Result<String, String> {
    fn sorted(v: serde_json::Value) -> serde_json::Value {
        match v {
            serde_json::Value::Object(m) => {
                let mut entries = m.into_iter().collect::<Vec<_>>();
                entries.sort_by(|a, b| a.0.cmp(&b.0));
                serde_json::Value::Object(
                    entries.into_iter().map(|(k, v)| (k, sorted(v))).collect(),
                )
            }
            serde_json::Value::Array(a) => {
                serde_json::Value::Array(a.into_iter().map(sorted).collect())
            }
            v => v,
        }
    }
    Ok(sha256_bytes(
        &serde_json::to_vec(&sorted(
            serde_json::to_value(lib).map_err(|e| e.to_string())?,
        ))
        .map_err(|e| e.to_string())?,
    ))
}
pub(super) fn read_library(data: &Path) -> Result<Library, String> {
    let path = data.join("library.json");
    regular(&path)?;
    match fs::read(&path) {
        Ok(raw) => serde_json::from_slice(&raw).map_err(|e| format!("资源库不可读：{e}")),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Library::default()),
        Err(e) => Err(e.to_string()),
    }
}
pub(super) fn ids(data: &Path) -> Result<Vec<String>, String> {
    let root = data.join("recycle-bin");
    regular(&root)?;
    let entries = match fs::read_dir(&root) {
        Ok(e) => e,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(vec![]),
        Err(e) => return Err(e.to_string()),
    };
    let mut ids = vec![];
    for entry in entries {
        let entry = entry.map_err(|e| e.to_string())?;
        let id = entry.file_name().to_string_lossy().into_owned();
        if uuid::Uuid::parse_str(&id).is_ok() {
            ids.push(id);
        }
    }
    ids.sort();
    Ok(ids)
}
