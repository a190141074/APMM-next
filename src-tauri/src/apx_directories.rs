//! APX 按平台保存目录；探测只返回候选，确认后仅修改所选平台的单个路径。
//! 修改日期：2026-12-08。核验渠道身份、合并目录别名并统一 LocalLow 默认落点。
//! Modified by OpenAI - 2026-12-15。Steam 国服测试版与正式版共用游戏目录配置。
use crate::{
    configured_plugin_dir, load_library, normalize_windows_path, plugin_platform_info,
    save_library, AppState, Settings,
};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use ts_rs::TS;
mod matching;

pub(crate) const DIRECTORY_POLICY_KEEP: &str = "keep";
pub(crate) const DIRECTORY_POLICY_ONCE: &str = "once";

fn directory_policy_key(platform: &str, which: &str) -> String {
    format!("{}:{which}", directory_platform_key(platform))
}

fn directory_platform_key(platform: &str) -> &str {
    if platform.eq_ignore_ascii_case("CN_STEAM_TEST") {
        "CN_STEAM"
    } else {
        platform
    }
}

pub(crate) fn directory_policy<'a>(
    settings: &'a Settings,
    platform: &str,
    which: &str,
) -> Option<&'a str> {
    settings
        .plugin_directory_policies
        .get(&directory_policy_key(platform, which))
        .map(String::as_str)
}

pub(crate) fn should_auto_repair(policy: Option<&str>) -> bool {
    !matches!(policy, Some(DIRECTORY_POLICY_KEEP))
}

fn validate_policy(policy: &str) -> Result<(), String> {
    if matches!(
        policy,
        DIRECTORY_POLICY_KEEP | DIRECTORY_POLICY_ONCE | "repair"
    ) {
        Ok(())
    } else {
        Err("未知的目录保留策略".into())
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub(crate) struct PluginDirectories {
    pub(crate) locallow: Option<String>,
    pub(crate) data: Option<String>,
    pub(crate) root: Option<String>,
}

/// 旧版的全局路径只迁给原来选中的渠道，不覆盖已经保存的渠道配置。
pub(crate) fn migrate_plugin_directories(settings: &mut Settings) {
    let platform = settings
        .plugin_platform
        .as_deref()
        .filter(|key| plugin_platform_info(key).is_some())
        .unwrap_or(crate::PLUGIN_DEFAULT_PLATFORM);
    let platform = directory_platform_key(platform).to_string();
    let legacy = PluginDirectories {
        locallow: settings.plugin_locallow_dir.take(),
        data: settings.plugin_data_dir.take(),
        root: settings.plugin_root_dir.take(),
    };
    if legacy.locallow.is_none() && legacy.data.is_none() && legacy.root.is_none() {
        return;
    }
    let paths = settings.plugin_directories.entry(platform).or_default();
    if paths.locallow.is_none() {
        paths.locallow = legacy.locallow;
    }
    if paths.data.is_none() {
        paths.data = legacy.data;
    }
    if paths.root.is_none() {
        paths.root = legacy.root;
    }
}

/// 单个路径变更不能连带改写同平台其他路径或其他平台配置。
pub(crate) fn set_directory(
    settings: &mut Settings,
    platform: &str,
    which: &str,
    path: String,
) -> Result<(), String> {
    set_directory_with_policy(settings, platform, which, path, None)
}

pub(crate) fn set_directory_with_policy(
    settings: &mut Settings,
    platform: &str,
    which: &str,
    path: String,
    policy: Option<&str>,
) -> Result<(), String> {
    validate_request(platform, which)?;
    if let Some(policy) = policy {
        validate_policy(policy)?;
    }
    let value = Some(normalize_windows_path(&path).to_string_lossy().into_owned());
    let paths = settings
        .plugin_directories
        .entry(directory_platform_key(platform).into())
        .or_default();
    match which {
        "locallow" => paths.locallow = value,
        "data" => paths.data = value,
        "root" => paths.root = value,
        _ => unreachable!(),
    }
    if let Some(policy) = policy {
        let key = directory_policy_key(platform, which);
        if policy == "repair" {
            settings.plugin_directory_policies.remove(&key);
        } else {
            settings
                .plugin_directory_policies
                .insert(key, policy.to_string());
        }
    }
    Ok(())
}

fn validate_request(platform: &str, which: &str) -> Result<(), String> {
    if plugin_platform_info(platform).is_none() {
        return Err("未知的平台".into());
    }
    if platform == "CN_ANDROID" {
        return Err("Android 不设置本机游戏目录".into());
    }
    if !matches!(which, "locallow" | "data" | "root") {
        return Err("未知的目录类型".into());
    }
    Ok(())
}

pub(crate) fn configured_directory(
    settings: &Settings,
    platform: &str,
    which: &str,
) -> Option<PathBuf> {
    let key = directory_platform_key(platform);
    let paths = settings
        .plugin_directories
        .get(key)
        .or_else(|| settings.plugin_directories.get(platform))?;
    configured_plugin_dir(match which {
        "locallow" => paths.locallow.clone(),
        "data" => paths.data.clone(),
        "root" => paths.root.clone(),
        _ => None,
    })
}

/// 游戏根目录只读取当前平台配置或该平台唯一匹配的安装，不借用其他平台的 modimg。
pub(crate) fn platform_game_root(settings: &Settings, platform: &str) -> Option<PathBuf> {
    configured_directory(settings, platform, "root")
        .or_else(|| {
            configured_directory(settings, platform, "data")
                .and_then(|data| data.parent().map(Path::to_path_buf))
        })
        .or_else(|| {
            let roots = detected_game_roots(settings, platform);
            (roots.len() == 1).then(|| roots[0].clone())
        })
}

/// 展示、安装与还原共用 LocalLow 身份；手动覆盖优先，默认值从当前安装的 app.info 推导。
pub(crate) fn platform_locallow_directory(
    settings: &Settings,
    platform: &str,
    base: Option<PathBuf>,
) -> Option<PathBuf> {
    if platform == "CN_ANDROID" {
        return None;
    }
    if let Some(configured) = configured_directory(settings, platform, "locallow") {
        return Some(configured);
    }
    let base = base?;
    let (_, _, product, data_name) = plugin_platform_info(platform)?;
    let roots = platform_game_root(settings, platform)
        .map(|root| vec![root])
        .unwrap_or_else(|| detected_game_roots(settings, platform));
    let candidates = matching::locallow_candidates(&roots, data_name, product, &base);
    let first = candidates.first()?;
    let identity = matching::path_identity(first);
    candidates
        .iter()
        .all(|path| matching::path_identity(path) == identity)
        .then(|| first.clone())
}

/// 同名 Data 目录不能区分 TapTap、哔哩哔哩和 WeGame，只接受它们各自配置的根目录。
fn detected_game_roots(settings: &Settings, platform: &str) -> Vec<PathBuf> {
    let Some((_, _, _, data_name)) = plugin_platform_info(platform) else {
        return Vec::new();
    };
    if data_name.is_empty() {
        return Vec::new();
    }
    let mut roots = Vec::new();
    let mut add = |root: PathBuf| {
        if root.join(data_name).is_dir() && !roots.contains(&root) {
            roots.push(root);
        }
    };
    if let Some(root) = configured_directory(settings, platform, "root") {
        add(root);
    }
    if let Some(data) = configured_directory(settings, platform, "data") {
        if let Some(root) = data.parent() {
            add(root.into());
        }
    }
    if matches!(platform, "CN_STEAM" | "CN_STEAM_TEST" | "INT_STEAM") {
        if let Some(root) = Path::new(&settings.modimg_path).parent() {
            add(root.into());
        }
        for library in crate::game::steam_libraries() {
            let install = library.join("common").join("Astral Party");
            add(install.clone());
            if let Ok(entries) = std::fs::read_dir(install) {
                for entry in entries.flatten() {
                    if entry.path().is_dir() {
                        add(entry.path());
                    }
                }
            }
        }
    }
    matching::unique_existing(roots)
}

/// 返回当前平台的存在目录，多个安装保留为候选，不选择首项，也不创建游戏目录。
pub(crate) fn directory_candidates(
    settings: &Settings,
    platform: &str,
    which: &str,
    locallow_base: Option<PathBuf>,
) -> Result<Vec<String>, String> {
    validate_request(platform, which)?;
    let (_, _, locallow_name, data_name) = plugin_platform_info(platform).unwrap();
    let mut candidates = Vec::new();
    if let Some(path) = configured_directory(settings, platform, which) {
        let matches = match which {
            "root" => path.join(data_name).is_dir(),
            "data" => path
                .file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| name.eq_ignore_ascii_case(data_name)),
            _ => true,
        };
        if matches {
            candidates.push(path);
        }
    }
    let roots = detected_game_roots(settings, platform);
    if which == "locallow" {
        if let Some(base) = locallow_base {
            candidates.extend(matching::locallow_candidates(
                &roots,
                data_name,
                locallow_name,
                &base,
            ));
        }
    } else {
        for root in roots {
            candidates.push(if which == "data" {
                root.join(data_name)
            } else {
                root
            });
        }
    }
    Ok(matching::unique_existing(candidates)
        .into_iter()
        .map(|p| p.to_string_lossy().into_owned())
        .collect())
}

/// 返回当前平台通过结构核验的候选，不直接收录仅存在但身份不匹配的已保存路径。
pub(crate) fn repair_directory_candidates(
    settings: &Settings,
    platform: &str,
    which: &str,
    locallow_base: Option<PathBuf>,
) -> Result<Vec<String>, String> {
    validate_request(platform, which)?;
    let (_, _, locallow_name, data_name) = plugin_platform_info(platform).unwrap();
    let mut candidates = Vec::new();
    let roots = detected_game_roots(settings, platform);
    if which == "locallow" {
        if let Some(base) = locallow_base {
            candidates.extend(matching::locallow_candidates(
                &roots,
                data_name,
                locallow_name,
                &base,
            ));
        }
    } else {
        for root in roots {
            candidates.push(if which == "data" {
                root.join(data_name)
            } else {
                root
            });
        }
    }
    Ok(matching::unique_existing(candidates)
        .into_iter()
        .map(|path| path.to_string_lossy().into_owned())
        .collect())
}

/// 软件版本变化时自动修正唯一可确认的旧目录；多安装或无候选时保留原值。
pub(crate) fn auto_repair_directories(settings: &mut Settings, version: &str) -> bool {
    auto_repair_directories_with(settings, version, |settings, platform, which| {
        repair_directory_candidates(settings, platform, which, crate::locallow_root())
    })
}

fn auto_repair_directories_with(
    settings: &mut Settings,
    version: &str,
    mut candidates_for: impl FnMut(&Settings, &str, &str) -> Result<Vec<String>, String>,
) -> bool {
    if settings.plugin_directory_version.as_deref() == Some(version) {
        return false;
    }
    if settings.plugin_directories.is_empty() {
        return false;
    }
    let platforms: Vec<String> = settings.plugin_directories.keys().cloned().collect();
    let mut changed = false;
    for platform in platforms {
        for which in ["locallow", "data", "root"] {
            let policy = directory_policy(settings, &platform, which);
            if !should_auto_repair(policy) {
                continue;
            }
            let current = configured_directory(settings, &platform, which);
            // 当前安装也是有效候选，不能删掉它后把另一个安装误判为唯一结果。
            let alternatives = candidates_for(settings, &platform, which).unwrap_or_default();
            if alternatives.len() == 1 {
                let same = current.as_ref().is_some_and(|path| {
                    matching::path_identity(path)
                        == matching::path_identity(&normalize_windows_path(&alternatives[0]))
                });
                if !same
                    && set_directory_with_policy(
                        settings,
                        &platform,
                        which,
                        alternatives[0].clone(),
                        Some("repair"),
                    )
                    .is_ok()
                {
                    changed = true;
                }
            }
            if directory_policy(settings, &platform, which) == Some(DIRECTORY_POLICY_ONCE) {
                settings
                    .plugin_directory_policies
                    .remove(&directory_policy_key(&platform, which));
                changed = true;
            }
        }
    }
    if settings.plugin_directory_version.as_deref() != Some(version) {
        settings.plugin_directory_version = Some(version.to_string());
        changed = true;
    }
    changed
}

/// 在启动恢复完成后，按新软件版本检查一次 APX 目录并保存唯一匹配的修正。
pub(crate) fn repair_directories_after_software_update() -> Result<(), String> {
    let mut lib = load_library();
    if auto_repair_directories(&mut lib.settings, env!("CARGO_PKG_VERSION")) {
        save_library(&lib)?;
    }
    Ok(())
}

#[tauri::command(rename_all = "camelCase")]
pub(crate) async fn plugin_match_directory(
    platform: String,
    which: String,
    repair: Option<bool>,
) -> Result<Vec<String>, String> {
    // 扫描在阻塞线程执行；读取候选不写入配置、不改变工作区游戏路径。
    tauri::async_runtime::spawn_blocking(move || {
        if repair.unwrap_or(false) {
            repair_directory_candidates(
                &load_library().settings,
                &platform,
                &which,
                crate::locallow_root(),
            )
        } else {
            directory_candidates(
                &load_library().settings,
                &platform,
                &which,
                crate::locallow_root(),
            )
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command(rename_all = "camelCase")]
pub(crate) fn plugin_set_directory(
    platform: String,
    which: String,
    path: String,
    policy: Option<String>,
    state: tauri::State<AppState>,
) -> Result<PluginDirectories, String> {
    validate_request(&platform, &which)?;
    let target = normalize_windows_path(&path);
    if target.as_os_str().is_empty() || !target.is_absolute() || !target.is_dir() {
        return Err("请选择存在的绝对目录路径".into());
    }
    let _guard = state.mutation.lock().map_err(|_| "库写入锁已损坏")?;
    let mut lib = load_library();
    set_directory_with_policy(
        &mut lib.settings,
        &platform,
        &which,
        path,
        policy.as_deref(),
    )?;
    save_library(&lib)?;
    Ok(lib
        .settings
        .plugin_directories
        .get(directory_platform_key(&platform))
        .cloned()
        .unwrap_or_default())
}

#[cfg(test)]
#[path = "../../test/rust/apx_directories/tests.rs"]
mod tests;
