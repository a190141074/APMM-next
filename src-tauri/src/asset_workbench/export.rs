//! 将已验证原图复制到全新导出目录；最终清单通过任务提交闸门裁决取消。修改记录：2026-11-27。
use super::*;

fn component(raw: &str) -> String {
    let mut name: String = raw
        .chars()
        .map(|c| {
            if c.is_control() || "<>:\"/\\|?*".contains(c) {
                '_'
            } else {
                c
            }
        })
        .take(120)
        .collect();
    name = name.trim().trim_end_matches(['.', ' ']).to_string();
    if name.is_empty() || name == "." || name == ".." {
        name = "unknown".into();
    }
    let stem = name
        .split('.')
        .next()
        .unwrap_or_default()
        .to_ascii_uppercase();
    if matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL")
        || (stem.len() == 4
            && (stem.starts_with("COM") || stem.starts_with("LPT"))
            && stem.as_bytes()[3].is_ascii_digit())
    {
        name.insert(0, '_');
    }
    name
}

/// APMM 资源保持 canonical 文件名；通用素材附带来源身份，避免跨包同名覆盖。
pub(super) fn relative_path(row: &AssetRecord, collision: bool) -> PathBuf {
    let mut path = PathBuf::from(component(&category_label(&row.category)));
    if row.resource_key.is_some() || row.canonical.is_some() {
        let id = row.entity_id.as_deref().unwrap_or("unknown");
        let name = row.entity_name.as_deref().unwrap_or(id);
        path.push(component(&format!("{name} ({id})")));
        let label = section_defs()
            .into_iter()
            .find(|d| d.key == row.section)
            .map(|d| d.label)
            .unwrap_or_else(|| row.section.clone());
        path.push(component(&label));
    } else {
        path.push(component(
            row.package_name.as_deref().unwrap_or("未分类来源"),
        ));
    }
    let name = row
        .canonical
        .as_deref()
        .filter(|name| {
            !name.is_empty()
                && name
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
        })
        .map(String::from)
        .unwrap_or_else(|| component(&row.name));
    let suffix = if collision || row.canonical.is_none() {
        let digest = Sha256::digest(row.id.as_bytes());
        format!(
            "--{}",
            digest[..6]
                .iter()
                .map(|byte| format!("{byte:02x}"))
                .collect::<String>()
        )
    } else {
        String::new()
    };
    path.push(format!("{name}{suffix}.png"));
    path
}

pub(super) fn destination(raw: &str) -> Result<PathBuf, String> {
    let path = Path::new(raw)
        .canonicalize()
        .map_err(|_| "请选择已存在的导出目录")?;
    if !path.is_dir() {
        return Err("导出目标不是目录".into());
    }
    let lib = load_library();
    let mut forbidden = vec![
        data_dir(),
        PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap()
            .to_path_buf(),
        crate::staging::root(),
    ];
    if !lib.settings.outimg_path.trim().is_empty() {
        forbidden.push(PathBuf::from(&lib.settings.outimg_path));
    }
    let platform = lib
        .settings
        .plugin_platform
        .as_deref()
        .unwrap_or(crate::PLUGIN_DEFAULT_PLATFORM);
    if let Some(cache) =
        crate::apx_directories::configured_directory(&lib.settings, platform, "locallow")
    {
        forbidden.push(cache);
    }
    if let Some(profile) = std::env::var_os("USERPROFILE") {
        forbidden.push(PathBuf::from(profile).join("AppData/LocalLow"));
    }
    if let Some(workspace) = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .and_then(Path::parent)
    {
        forbidden.push(workspace.to_path_buf());
    }
    if let Some(game) = Path::new(&lib.settings.modimg_path)
        .parent()
        .filter(|p| !p.as_os_str().is_empty())
    {
        forbidden.push(game.to_path_buf());
    }
    for root in forbidden {
        if root.canonicalize().is_ok_and(|root| path.starts_with(root)) {
            return Err("导出目录不能位于游戏、源码、缓存或工作区数据内".into());
        }
    }
    Ok(path)
}

pub(super) fn run(
    app: &tauri::AppHandle,
    id: &str,
    args: &Value,
    index: AssetIndex,
    ids: &[String],
    cancel: &AtomicBool,
    extraction: Option<Value>,
) -> Result<Value, String> {
    let destination = destination(args["destination"].as_str().ok_or("缺少导出目录")?)?;
    let selected: HashSet<_> = ids.iter().cloned().collect();
    let include_atlases = args["includeAtlases"].as_bool().unwrap_or(false);
    let mut export_ids = selected.clone();
    if include_atlases {
        for row in &index.resources {
            if selected.contains(&row.id) {
                if let Some(atlas) = &row.atlas_id {
                    export_ids.insert(atlas.clone());
                }
            }
        }
    }
    let rows: Vec<_> = index
        .resources
        .iter()
        .filter(|row| export_ids.contains(&row.id))
        .collect();
    let directory = destination.join(format!(
        "APMM-assets-{}-{}",
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs(),
        &uuid::Uuid::new_v4().to_string()[..8]
    ));
    fs::create_dir(&directory).map_err(|e| e.to_string())?;
    copy_rows(
        &root(),
        &directory,
        &index,
        &rows,
        cancel,
        extraction,
        |done, total| {
            app.state::<crate::tasks::TaskManager>().update(
                app,
                id,
                "export",
                "正在导出已验证原图",
                done as f64,
                Some(total as f64),
            );
        },
        || crate::tasks::commit_phase(app),
    )
}

/// 复制与校验保持逐项完成；进度和最终提交裁决由调用方接入同一任务所有者。
pub(crate) fn copy_rows(
    source_root: &Path,
    directory: &Path,
    index: &AssetIndex,
    rows: &[&AssetRecord],
    cancel: &AtomicBool,
    extraction: Option<Value>,
    mut progress: impl FnMut(usize, usize),
    enter_commit: impl FnOnce() -> Result<(), String>,
) -> Result<Value, String> {
    let mut errors = Vec::new();
    let mut files = Vec::new();
    let mut names = HashSet::new();
    for (number, row) in rows.iter().enumerate() {
        if cancel.load(Ordering::Acquire) {
            return Err(format!(
                "导出已取消，已导出 {} 张图片保留在 {}",
                files.len(),
                directory.display()
            ));
        }
        let attempt: Result<Value, String> = (|| {
            if row.status != "ready" {
                return Err(row
                    .diagnostic
                    .clone()
                    .unwrap_or_else(|| format!("资源尚未就绪：{}", row.status)));
            }
            let source = checked_image(source_root, row)?;
            let mut relative = relative_path(row, false);
            if !names.insert(relative.to_string_lossy().to_lowercase()) {
                relative = relative_path(row, true);
                if !names.insert(relative.to_string_lossy().to_lowercase()) {
                    return Err("导出文件身份冲突".into());
                }
            }
            let target = directory.join(&relative);
            crate::staging::copy_new(&source, &target)?;
            if !crate::originals::valid_local(&target, row.sha256.as_deref().unwrap_or_default()) {
                // 此文件仅由当前任务在独占的新目录创建，校验失败时不能把它留作有效导出。
                fs::remove_file(&target)
                    .map_err(|error| format!("导出校验失败，清理本次文件失败：{error}"))?;
                return Err("导出后摘要校验失败".into());
            }
            Ok(
                json!({"id":row.id,"name":row.name,"file":relative.to_string_lossy().replace('\\',"/"),"sha256":row.sha256,"width":row.width,"height":row.height,"atlasId":row.atlas_id,"packageName":row.package_name}),
            )
        })();
        match attempt {
            Ok(file) => files.push(file),
            Err(message) => errors.push(json!({"id":row.id,"name":row.name,"message":message})),
        }
        progress(number + 1, rows.len());
    }
    let mut report = json!({"status":if errors.is_empty(){"ok"}else{"partial"},"message":format!("已导出 {} 张图片，失败 {} 项",files.len(),errors.len()),"exported":files.len(),"failed":errors.len(),"failedIds":errors.iter().filter_map(|v|v["id"].as_str()).collect::<Vec<_>>(),"errors":errors,"files":files,"destination":directory,"catalogFingerprint":index.catalog_fingerprint,"sourceVersion":index.source_version,"extraction":extraction});
    // 与取消请求共用任务锁：已接受的取消必须返回错误；进入提交后拒绝后续取消。
    if let Err(diagnostic) = enter_commit() {
        let message = format!(
            "导出已取消，已导出 {} 张图片保留在 {}",
            files.len(),
            directory.display()
        );
        report["status"] = json!("cancelled");
        report["message"] = json!(message);
        report["diagnostic"] = json!(diagnostic);
        return match crate::portable_update::write_json(
            &directory.join("asset-manifest.json"),
            &report,
        ) {
            Ok(()) => Err(message),
            Err(error) => Err(format!("{message}；取消诊断清单保存失败：{error}")),
        };
    }
    crate::portable_update::write_json(&directory.join("asset-manifest.json"), &report)?;
    Ok(report)
}
