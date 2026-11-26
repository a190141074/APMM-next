//! 固定类别的只读存储总览。配置只读一次，不调用会迁移或保存 Library 的加载入口。
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
};
use ts_rs::TS;
#[path = "storage_usage_scan.rs"]
mod scanner;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "kebab-case")]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub(crate) enum StorageCategory {
    Vault,
    Index,
    Originals,
    Previews,
    Thumbnails,
    DerivedCache,
    Downloads,
    ApxCache,
    ApxRecords,
    Auxiliary,
    Recovery,
    ImportStaging,
    Logs,
    Webview,
}
#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub(crate) struct StorageLocation {
    pub path: String,
    pub state: String,
    pub can_reveal: bool,
}
#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub(crate) struct StorageUsageEntry {
    pub category: StorageCategory,
    pub label: String,
    pub owner: String,
    pub rebuildable: bool,
    pub protected: bool,
    #[ts(type = "number")]
    pub bytes: u64,
    #[ts(type = "number")]
    pub files: u64,
    #[ts(type = "number")]
    pub error_count: u64,
    pub errors: Vec<String>,
    #[ts(type = "number")]
    pub skipped_links: u64,
    #[ts(type = "number")]
    pub overlap_roots: u64,
    pub locations: Vec<StorageLocation>,
}
#[derive(Debug, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub(crate) struct StorageUsage {
    pub entries: Vec<StorageUsageEntry>,
    #[ts(type = "number")]
    pub bytes: u64,
    #[ts(type = "number")]
    pub files: u64,
}
struct Definition {
    category: StorageCategory,
    label: &'static str,
    owner: &'static str,
    rebuildable: bool,
    protected: bool,
    roots: Vec<PathBuf>,
}

/// 只读磁盘上的设置快照；损坏或被占用的索引必须向调用方报错。
fn settings(data: &Path) -> Result<crate::Settings, String> {
    let path = data.join("library.json");
    match scanner::plain_root(&std::path::absolute(&path).map_err(|e| e.to_string())?) {
        Ok(metadata) if scanner::linked(&metadata) => {
            return Err("资源索引路径包含链接，无法读取存储配置".into())
        }
        Ok(_) => {}
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return Ok(crate::Settings::default())
        }
        Err(error) => return Err(format!("读取存储配置失败：{error}")),
    }
    let raw = fs::read(&path).map_err(|e| format!("读取存储配置失败：{e}"))?;
    let lib: crate::Library =
        serde_json::from_slice(&raw).map_err(|e| format!("存储配置索引无效：{e}"))?;
    Ok(lib.settings)
}

fn definitions(data: &Path, stage: &Path, settings: &crate::Settings) -> Vec<Definition> {
    use StorageCategory::*;
    let mut originals = vec![data.join("assets")];
    if !settings.asset_root.trim().is_empty() {
        originals.push(PathBuf::from(settings.asset_root.trim()));
    }
    if let Some(path) = crate::effective_outimg_dir(settings) {
        originals.push(path);
    }
    let mut recovery = vec![
        data.join("updates"),
        data.join("library.json.bak"),
        data.join("migration-pending.json"),
        data.join("resource-transactions"),
        data.join("recycle-bin"),
        data.join("library-backups"),
    ];
    // 更新助手与迁移在共享暂存根中持有恢复材料，按固定前缀分配给保护类别。
    if scanner::plain_root(stage).is_ok_and(|m| m.is_dir() && !scanner::linked(&m)) {
        if let Ok(entries) = fs::read_dir(stage) {
            for entry in entries.flatten() {
                let name = entry.file_name();
                let name = name.to_string_lossy();
                if name.starts_with("application-update-") || name.starts_with("migration-backup-")
                {
                    recovery.push(entry.path());
                }
            }
        }
    }
    let mut rows = vec![];
    let mut add = |category, label, owner, rebuildable, protected, roots| {
        rows.push(Definition {
            category,
            label,
            owner,
            rebuildable,
            protected,
            roots,
        })
    };
    add(
        Vault,
        "Vault 资源库",
        "用户导入与候选资源",
        false,
        true,
        vec![data.join("vault")],
    );
    add(
        Index,
        "资源索引",
        "用户资源与设置的权威记录",
        false,
        true,
        vec![data.join("library.json")],
    );
    add(
        Originals,
        "原图与资产",
        "应用提取资产及已配置的外部原图；外部目录归用户所有",
        false,
        true,
        originals,
    );
    add(
        Previews,
        "预览",
        "下载预览与生成的 Mod 预览",
        true,
        false,
        vec![crate::preview_cache_dir(), crate::mod_preview::root()],
    );
    add(
        Thumbnails,
        "缩略图",
        "应用派生图片",
        true,
        false,
        vec![data.join("cache/thumbnails")],
    );
    add(
        DerivedCache,
        "派生索引缓存",
        "应用扫描、校验与工作区快照",
        true,
        false,
        vec![data.join("cache"), data.join("modimg-scan-cache.json")],
    );
    add(
        Downloads,
        "下载缓存",
        "更新与插件共享的校验下载",
        true,
        false,
        vec![data.join("cache/downloads")],
    );
    add(
        ApxCache,
        "APX 缓存",
        "应用持有的分平台补丁缓存",
        true,
        false,
        vec![crate::apx_cache_root()],
    );
    add(
        ApxRecords,
        "APX 安装与备份记录",
        "应用持有的清单、收据与恢复材料，不包含游戏根目录",
        false,
        true,
        vec![data.join("plugins")],
    );
    add(
        Auxiliary,
        "辅助插件与扩展",
        "应用安装的资产工具、UI 预览和扩展设置",
        false,
        true,
        vec![data.join("auxiliary")],
    );
    add(
        Recovery,
        "更新备份与恢复材料",
        "更新、迁移、资源事务与候选移除的恢复证据",
        false,
        true,
        recovery,
    );
    add(
        ImportStaging,
        "导入与迁移暂存",
        "工作盘暂存及可继续审查的导入会话",
        false,
        true,
        vec![stage.to_path_buf(), data.join("import-sessions")],
    );
    add(
        Logs,
        "日志",
        "应用诊断与排错证据",
        false,
        true,
        vec![data.join("logs")],
    );
    let webview = std::env::var_os("WEBVIEW2_USER_DATA_FOLDER")
        .map(PathBuf::from)
        .unwrap_or_else(|| data.join("webview"));
    add(
        Webview,
        "WebView 资料",
        "当前 WebView2 用户资料，可能由环境变量指定在外部目录",
        false,
        true,
        vec![webview],
    );
    rows
}

fn measure(rows: Vec<Definition>) -> StorageUsage {
    let all_roots: Vec<_> = rows.iter().flat_map(|row| row.roots.clone()).collect();
    let mut seen = vec![];
    let mut usage = StorageUsage {
        entries: vec![],
        bytes: 0,
        files: 0,
    };
    for row in rows {
        let mut entry = StorageUsageEntry {
            category: row.category,
            label: row.label.into(),
            owner: row.owner.into(),
            rebuildable: row.rebuildable,
            protected: row.protected,
            bytes: 0,
            files: 0,
            error_count: 0,
            errors: vec![],
            skipped_links: 0,
            overlap_roots: 0,
            locations: vec![],
        };
        for root in row.roots {
            let scan = scanner::scan(&root, &all_roots, &mut seen);
            entry.bytes = entry.bytes.saturating_add(scan.bytes);
            entry.files = entry.files.saturating_add(scan.files);
            entry.error_count += scan.error_count;
            entry.errors.extend(
                scan.errors
                    .into_iter()
                    .take(32usize.saturating_sub(entry.errors.len())),
            );
            entry.skipped_links += scan.skipped_links;
            entry.overlap_roots += scan.overlap_roots;
            entry.locations.push(StorageLocation {
                path: root.to_string_lossy().into_owned(),
                state: scan.state.into(),
                can_reveal: scan.can_reveal,
            });
        }
        usage.bytes = usage.bytes.saturating_add(entry.bytes);
        usage.files = usage.files.saturating_add(entry.files);
        usage.entries.push(entry);
    }
    usage
}

/// 元数据扫描在阻塞线程中进行，不占用 Library 锁，也不触发库加载迁移。
#[tauri::command]
pub(crate) async fn storage_usage() -> Result<StorageUsage, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let data = crate::data_dir();
        let settings = settings(&data)?;
        Ok(measure(definitions(
            &data,
            &crate::staging::root(),
            &settings,
        )))
    })
    .await
    .map_err(|error| format!("存储统计线程失败：{error}"))?
}

fn selected_location(category: &str) -> Result<PathBuf, String> {
    let category: StorageCategory =
        serde_json::from_value(serde_json::Value::String(category.into()))
            .map_err(|_| "未知存储类别")?;
    let data = crate::data_dir();
    let settings = settings(&data)?;
    let row = definitions(&data, &crate::staging::root(), &settings)
        .into_iter()
        .find(|row| row.category == category)
        .ok_or("未知存储类别")?;
    for path in row.roots {
        let path = std::path::absolute(&path).map_err(|e| e.to_string())?;
        if scanner::plain_root(&path)
            .is_ok_and(|m| !scanner::linked(&m) && (m.is_file() || m.is_dir()))
        {
            return Ok(path);
        }
    }
    Err("此类别当前没有可打开的普通文件或目录".into())
}

/// 前端仅提交固定类别；每次打开前重新核对当前配置、存在性和链接边界。
#[tauri::command(rename_all = "camelCase")]
pub(crate) async fn storage_location_reveal(category: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let path = selected_location(&category)?;
        let metadata = scanner::plain_root(&path).map_err(|e| e.to_string())?;
        if scanner::linked(&metadata) {
            return Err("存储位置已被替换为链接".into());
        }
        #[cfg(windows)]
        let mut command = {
            let mut command = std::process::Command::new("explorer.exe");
            if metadata.is_file() {
                let mut selection = std::ffi::OsString::from("/select,");
                selection.push(&path);
                command.arg(selection);
            } else {
                command.arg(&path);
            }
            command
        };
        #[cfg(not(windows))]
        let mut command = {
            #[cfg(target_os = "macos")]
            let mut command = std::process::Command::new("open");
            #[cfg(not(target_os = "macos"))]
            let mut command = std::process::Command::new("xdg-open");
            command.arg(if metadata.is_file() {
                path.parent().ok_or("文件父目录不存在")?
            } else {
                path.as_path()
            });
            command
        };
        command
            .spawn()
            .map_err(|e| format!("无法打开存储位置：{e}"))?;
        Ok(())
    })
    .await
    .map_err(|error| format!("打开存储位置线程失败：{error}"))?
}

#[cfg(test)]
#[path = "../../test/rust/storage_usage_tests.rs"]
mod tests;
