//! 导入会话绑定原包与全部有效分卷；密码只用于即时解密验证，不进入来源记录。
use super::*;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct SourceFile {
    path: PathBuf,
    identity: String,
    hash: String,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct QueueSource {
    pub path: String,
    pub first_item: usize,
    pub item_count: usize,
    files: Vec<SourceFile>,
}
impl QueueSource {
    /// 解密前后核对同一组普通文件，避免读取期间换源后保存错误身份。
    pub fn capture(path: &str) -> Result<Self, String> {
        let source = Path::new(path);
        crate::import_sessions::regular(source)?;
        let candidates = if package_is_v3(path)? {
            let mut header = [0u8; 24];
            fs::File::open(source)
                .map_err(|e| e.to_string())?
                .read_exact(&mut header)
                .map_err(|e| e.to_string())?;
            package_volume_paths(source)
                .into_iter()
                .filter_map(|candidate| {
                    let mut found = [0u8; 24];
                    fs::File::open(&candidate)
                        .and_then(|mut file| file.read_exact(&mut found))
                        .ok()
                        .filter(|_| found == header)
                        .map(|_| candidate)
                })
                .collect::<Vec<_>>()
        } else {
            vec![source.to_path_buf()]
        };
        if candidates.is_empty() || candidates.len() > 100_000 {
            return Err("原包分卷数量无效".into());
        }
        let mut files = Vec::with_capacity(candidates.len());
        for path in candidates {
            crate::import_sessions::regular(&path)?;
            let identity =
                crate::directory_files::file_identity(&path).ok_or("无法核对原包文件身份")?;
            let hash = sha256_file(&path)?;
            if crate::directory_files::file_identity(&path).as_deref() != Some(&identity) {
                return Err("原包在读取期间发生变化".into());
            }
            files.push(SourceFile {
                path,
                identity,
                hash,
            });
        }
        Ok(Self {
            path: path.into(),
            first_item: 0,
            item_count: 0,
            files,
        })
    }
    pub fn validate(&self) -> Result<(), String> {
        let actual = Self::capture(&self.path)?;
        if actual.files != self.files {
            return Err("原包或分卷身份、摘要已变化，请重新创建导入会话".into());
        }
        Ok(())
    }
    /// 使用原包协议重新解密，确认保存的条目仍来自同一原包，而非只信任暂存清单。
    pub fn verify(
        &self,
        password: &str,
        saved: &[super::session_persistence::SavedFile],
    ) -> Result<(), String> {
        self.validate()?;
        let preview = package_import_inspect_blocking(
            serde_json::from_value(serde_json::json!({
                "path": self.path, "password": password
            }))
            .map_err(|e| e.to_string())?,
        )?;
        self.validate()?;
        let end = self
            .first_item
            .checked_add(self.item_count)
            .ok_or("来源条目范围无效")?;
        let expected = saved.get(self.first_item..end).ok_or("来源条目范围无效")?;
        if preview.files.len() != expected.len() {
            return Err("原包与会话条目数量不符".into());
        }
        for (mut actual, file) in preview.files.into_iter().zip(expected) {
            actual.preview_url = None;
            if serde_json::to_value(&actual).map_err(|e| e.to_string())?
                != serde_json::to_value(&file.meta).map_err(|e| e.to_string())?
            {
                return Err("原包与会话条目内容不符".into());
            }
        }
        Ok(())
    }
}
