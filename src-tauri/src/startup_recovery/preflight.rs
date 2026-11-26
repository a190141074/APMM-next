//! 恢复方案只做读取与摘要校验，不创建记录、不迁移候选、不清理安全点。
use super::paths;
use crate::*;
use std::collections::BTreeMap;
use ts_rs::TS;

#[derive(Debug, Clone, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub(crate) struct RecoveryCheck {
    pub label: String,
    pub ok: bool,
    pub detail: String,
}

#[derive(Debug, Clone, Default, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub(crate) struct RecoveryPreflight {
    pub source: String,
    pub destination: String,
    pub files: usize,
    #[ts(type = "number")]
    pub bytes: u64,
    #[ts(type = "number")]
    pub required_bytes: u64,
    #[ts(type = "number")]
    pub available_bytes: u64,
    pub source_identity: String,
    pub destination_identity: String,
    pub index_hash: String,
    pub checks: Vec<RecoveryCheck>,
    pub ready: bool,
    pub source_protected: bool,
    pub safety_points_protected: bool,
}

impl RecoveryPreflight {
    fn check(&mut self, label: &str, result: Result<String, String>) {
        let (ok, detail) = match result {
            Ok(detail) => (true, detail),
            Err(error) => (false, error),
        };
        self.checks.push(RecoveryCheck {
            label: label.into(),
            ok,
            detail,
        });
    }
}

fn payloads(lib: &Library) -> Result<BTreeMap<PathBuf, String>, String> {
    let mut files = BTreeMap::new();
    for resource in lib
        .heroes
        .values()
        .chain(lib.monsters.values())
        .flat_map(|entry| entry.sections.values())
        .flat_map(|section| section.resources.values())
    {
        if resource
            .active_hash
            .as_ref()
            .is_some_and(|active| !resource.files.iter().any(|file| &file.hash == active))
        {
            return Err("当前应用引用没有对应的候选记录".into());
        }
        for file in &resource.files {
            if file.hash.len() != 64 || !file.hash.bytes().all(|byte| byte.is_ascii_hexdigit()) {
                return Err("候选记录的 SHA-256 摘要无效".into());
            }
            // 空 relPath 沿用旧库的平铺载荷规则，但仍验证扩展名和路径边界。
            let raw = if file.rel_path.is_empty() {
                format!("{}{}", file.hash, file.ext)
            } else {
                file.rel_path.clone()
            };
            if raw.contains(':') || raw.contains('\0') {
                return Err("候选路径含非法路径或数据流".into());
            }
            let relative = crate::vault::safe_relative_path(&raw.replace('\\', "/"))
                .ok_or_else(|| format!("候选路径越界：{raw}"))?;
            if let Some(previous) = files.insert(relative, file.hash.to_ascii_lowercase()) {
                if !previous.eq_ignore_ascii_case(&file.hash) {
                    return Err("同一候选路径对应多个不同摘要".into());
                }
            }
        }
    }
    Ok(files)
}

fn verify_source(source: &Path, plan: &mut RecoveryPreflight) -> Result<String, String> {
    let state = super::inspect_at(source);
    if !state.ready || state.index_state == "missing" {
        return Err(state.issues.join("；") + "；来源必须包含有效的 library.json");
    }
    let index = source.join("library.json");
    let before = crate::file_verification::Stamp::read(&index)?;
    let raw = fs::read(&index).map_err(|error| error.to_string())?;
    let lib: Library = serde_json::from_slice(&raw).map_err(|error| error.to_string())?;
    if lib.version > crate::library::CURRENT_SCHEMA {
        return Err("来源索引已被替换为更高版本".into());
    }
    plan.index_hash = format!("{:x}", Sha256::digest(&raw));
    plan.bytes = raw.len() as u64;
    let files = payloads(&lib)?;
    for (relative, expected) in files {
        let path = source.join("vault").join(relative);
        paths::regular(&path)?;
        let stamp = crate::file_verification::Stamp::read(&path)?;
        let actual = sha256_file(&path)?;
        if actual != expected || crate::file_verification::Stamp::read(&path)? != stamp {
            return Err(format!(
                "候选载荷缺失、摘要不符或检查中改变：{}",
                path.display()
            ));
        }
        plan.bytes = plan
            .bytes
            .checked_add(stamp.len)
            .ok_or("来源载荷大小溢出")?;
        plan.files += 1;
    }
    if crate::file_verification::Stamp::read(&index)? != before
        || sha256_file(&index)? != plan.index_hash
    {
        return Err("来源索引在预检期间发生改变".into());
    }
    Ok(format!(
        "格式受支持，{} 个唯一候选的引用与 SHA-256 摘要一致",
        plan.files
    ))
}

/// 空间包含两份来源暂存、全部当前材料（含安全点）和固定余量；检查过程从不写入。
pub(crate) fn preflight_at(
    source: &Path,
    destination: &Path,
    available: Result<u64, String>,
) -> RecoveryPreflight {
    let mut plan = RecoveryPreflight {
        source: source.to_string_lossy().into_owned(),
        destination: destination.to_string_lossy().into_owned(),
        source_protected: true,
        safety_points_protected: true,
        ..Default::default()
    };
    let roots = (|| {
        let (source, source_identity) = paths::root(source)?;
        let (destination, destination_identity) = paths::root(destination)?;
        if source.starts_with(&destination)
            || destination.starts_with(&source)
            || source_identity == destination_identity
        {
            return Err("来源与当前数据目录重叠，不能用作恢复来源".into());
        }
        plan.source_identity = source_identity;
        plan.destination_identity = destination_identity;
        Ok((source, destination))
    })();
    match roots {
        Ok((source, destination)) => {
            plan.check("来源与目标边界", Ok("目录独立、无链接且身份可核验".into()));
            let source_check = verify_source(&source, &mut plan);
            plan.check("来源格式、引用与摘要", source_check);
            let target_check = paths::tree_bytes(&destination).and_then(|bytes| {
                plan.required_bytes = plan
                    .bytes
                    .checked_mul(2)
                    .and_then(|value| value.checked_add(bytes))
                    .and_then(|value| value.checked_add(16 * 1024 * 1024))
                    .ok_or("恢复计划空间溢出")?;
                Ok(format!("当前材料共 {bytes} 字节；既有安全点全部保留"))
            });
            plan.check("目标与安全点", target_check);
            let identity_check = (|| {
                if paths::identity(&source)? != plan.source_identity
                    || paths::identity(&destination)? != plan.destination_identity
                {
                    return Err("来源或目标目录在预检期间被替换".into());
                }
                Ok("读前读后目录身份一致".into())
            })();
            plan.check("目录身份复核", identity_check);
        }
        Err(error) => plan.check("来源与目标边界", Err(error)),
    }
    let space_check = available.and_then(|bytes| {
        plan.available_bytes = bytes;
        if bytes < plan.required_bytes {
            Err(format!(
                "可用 {bytes} 字节，计划至少需要 {} 字节",
                plan.required_bytes
            ))
        } else {
            Ok(format!("可用 {bytes} 字节，已计入暂存、当前材料与余量"))
        }
    });
    plan.check("可用空间", space_check);
    plan.ready = plan.checks.iter().all(|check| check.ok);
    plan
}
