//! 查重结果只在本进程保留有界快照；磁盘指纹是可重建缓存，不能充当删除凭据。
//! Modified by OpenAI - 2026-12-09
use super::*;
use std::collections::{BTreeMap, VecDeque};
use std::sync::OnceLock;

const MAX_SCANS: usize = 3;
pub(super) const MAX_ITEMS: usize = 20_000;
const MAX_CACHE_BYTES: u64 = 48 * 1024 * 1024;

#[derive(Clone)]
pub(super) struct Scanned {
    pub slot: ResourceSlot,
    pub candidate: SimilarityCandidate,
    pub fingerprint: fingerprint::Fingerprint,
    pub stamp: crate::file_verification::Stamp,
}
pub(super) struct ScanRecord {
    pub id: String,
    pub data: PathBuf,
    pub vault: PathBuf,
    pub items: Vec<Scanned>,
    pub scanned: usize,
    pub cached: usize,
    pub skipped: Vec<String>,
    pub comparisons: Vec<SlotScores>,
}
pub(super) struct SlotScores {
    pub indices: Vec<usize>,
    pub scores: Vec<f32>,
}
fn records() -> &'static Mutex<VecDeque<Arc<ScanRecord>>> {
    static RECORDS: OnceLock<Mutex<VecDeque<Arc<ScanRecord>>>> = OnceLock::new();
    RECORDS.get_or_init(|| Mutex::new(VecDeque::new()))
}
pub(super) fn insert(record: ScanRecord) -> Result<Arc<ScanRecord>, String> {
    let record = Arc::new(record);
    let mut saved = records().lock().map_err(|_| "查重结果锁不可用")?;
    saved.push_back(record.clone());
    while saved.len() > MAX_SCANS {
        saved.pop_front();
    }
    Ok(record)
}
pub(super) fn get(id: &str, data: &Path) -> Result<Arc<ScanRecord>, String> {
    let data = data.canonicalize().map_err(|error| error.to_string())?;
    records()
        .lock()
        .map_err(|_| "查重结果锁不可用")?
        .iter()
        .find(|record| record.id == id && record.data == data)
        .cloned()
        .ok_or_else(|| "查重结果已过期或程序已重启，请重新手动扫描".into())
}

#[derive(Default, Serialize, Deserialize)]
pub(super) struct FingerprintCache {
    algorithm: u32,
    pub entries: BTreeMap<String, fingerprint::Fingerprint>,
}
impl FingerprintCache {
    pub fn load(data: &Path) -> Self {
        let path = Self::path(data);
        let value = (|| {
            if fs::metadata(&path).ok()?.len() > MAX_CACHE_BYTES {
                return None;
            }
            let value: Self = serde_json::from_slice(&fs::read(path).ok()?).ok()?;
            (value.algorithm == fingerprint::ALGORITHM && value.entries.len() <= 8192)
                .then_some(value)
        })();
        let mut value = value.unwrap_or_else(|| Self {
            algorithm: fingerprint::ALGORITHM,
            entries: BTreeMap::new(),
        });
        value.entries.retain(|hash, image| {
            hash.len() == 64
                && hash.bytes().all(|b| b.is_ascii_hexdigit())
                && fingerprint::valid(image)
        });
        value
    }
    fn path(data: &Path) -> PathBuf {
        data.join("cache/candidate-similarity-v1.json")
    }
    pub fn save(&mut self, data: &Path) -> Result<(), String> {
        while self.entries.len() > 8192 {
            self.entries.pop_first();
        }
        crate::file_verification::write_cache(&Self::path(data), self)
    }
}

/// 只读快照不调用会迁移旧文件的 load_library，也不以备份库掩盖主索引错误。
pub(super) fn read_library_at(data: &Path) -> Result<Library, String> {
    use std::io::Read;
    let path = data.join("library.json");
    let file = match fs::File::open(&path) {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Library::default()),
        Err(error) => return Err(format!("无法读取资源索引：{error}")),
    };
    let mut bytes = Vec::new();
    file.take(64 * 1024 * 1024 + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    if bytes.len() > 64 * 1024 * 1024 {
        return Err("资源索引超过只读预算".into());
    }
    let lib: Library =
        serde_json::from_slice(&bytes).map_err(|error| format!("资源索引无法读取：{error}"))?;
    if lib.version > crate::library::CURRENT_SCHEMA {
        return Err("资源索引版本较新，请先更新应用".into());
    }
    Ok(lib)
}

/// 载荷必须仍是 Vault 内的普通文件；拒绝绝对路径、父级穿越和重解析点。
pub(super) fn candidate_path(vault: &Path, file: &FileEntry) -> Result<PathBuf, String> {
    use std::path::Component;
    let relative = if file.rel_path.is_empty() {
        format!("{}{}", file.hash, file.ext)
    } else {
        file.rel_path.clone()
    };
    if Path::new(&relative)
        .components()
        .any(|component| !matches!(component, Component::Normal(_)))
        || relative.contains(':')
    {
        return Err("候选路径不在受控资源库内".into());
    }
    let path = vault.join(relative);
    for item in path.ancestors() {
        let metadata =
            fs::symlink_metadata(item).map_err(|error| format!("{}：{error}", item.display()))?;
        let mut linked = metadata.file_type().is_symlink();
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            linked |= metadata.file_attributes() & 0x400 != 0;
        }
        if linked {
            return Err("候选路径包含链接，请先核对资源库".into());
        }
        if item == vault {
            break;
        }
    }
    if !path.is_file() {
        return Err("候选不是普通文件".into());
    }
    Ok(path)
}
