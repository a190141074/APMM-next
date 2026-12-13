//! 安装身份来自当前程序旁的发行标记，主目录登记只用于安装器的默认选址。
//! 修改记录：a190141074 于 2026-12-13 调整主安装位置登记与便携数据保留逻辑。
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
#[cfg(windows)]
use winreg::{enums::HKEY_CURRENT_USER, RegKey};

pub const UPGRADE_CODE: &str = "DF7031A2-E41A-465C-BCBA-4DF3FCB73894";
#[cfg(windows)]
const PRIMARY_KEY: &str = r"Software\Astral\APMMNext\Primary";
#[cfg(windows)]
const PORTABLE_DATA_KEY: &str = r"Software\Astral\APMMNext\PortableData";

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Identity {
    pub schema: u32,
    pub kind: String,
}

fn marked_kind(directory: &Path) -> Option<&'static str> {
    let raw = std::fs::read(directory.join("installation.json")).ok()?;
    let identity = serde_json::from_slice::<Identity>(&raw).ok()?;
    match (identity.schema, identity.kind.as_str()) {
        (1, "msi") => Some("msi"),
        (1, "portable") => Some("portable"),
        _ => None,
    }
}

pub fn kind_at(directory: &Path) -> &'static str {
    // 缺标记的旧副本仍可按便携版运行，但不能凭此兼容规则登记主目录。
    marked_kind(directory).unwrap_or("portable")
}

pub fn kind() -> &'static str {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(kind_at))
        .unwrap_or("portable")
}

pub fn installed_data() -> PathBuf {
    std::env::var_os("LOCALAPPDATA")
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir)
        .join("APMM")
}

pub fn data_for(directory: &Path) -> PathBuf {
    if kind_at(directory) == "msi" {
        msi_data_for(directory)
    } else {
        directory.join("data")
    }
}

/// 主程序与更新助手按同一本地记录选择数据目录，后续切换主安装位置不影响现有副本。
pub fn msi_data_for(directory: &Path) -> PathBuf {
    #[cfg(windows)]
    if directory.join("data").is_dir()
        && install_path(directory).is_some_and(|path| {
            RegKey::predef(HKEY_CURRENT_USER)
                .open_subkey(PORTABLE_DATA_KEY)
                .and_then(|key| key.get_value::<u32, _>(path))
                .ok()
                == Some(1)
        })
    {
        return directory.join("data");
    }
    #[cfg(not(windows))]
    let _ = directory;
    installed_data()
}

/// canonicalize 用于识别同一物理目录，写给 Windows Installer 时还原普通盘符或 UNC 路径。
#[cfg(windows)]
fn install_path(directory: &Path) -> Option<String> {
    let canonical = directory.canonicalize().ok()?;
    let text = canonical.to_str()?;
    if let Some(unc) = text.strip_prefix(r"\\?\UNC\") {
        return Some(format!(r"\\{unc}"));
    }
    let path = text.strip_prefix(r"\\?\").unwrap_or(text);
    Path::new(path).is_absolute().then(|| path.to_owned())
}

#[cfg(windows)]
fn installation_kind(directory: &Path) -> Option<&'static str> {
    if directory.is_absolute() && directory.join("astral-mod-manager.exe").is_file() {
        marked_kind(directory)
    } else {
        None
    }
}

/// 相同版本保持先前选择。登记目录已失效时允许其他有效副本接替。
#[cfg(windows)]
fn keep_primary(directory: &Path, recorded: &str, current: &semver::Version) -> bool {
    semver::Version::parse(recorded).is_ok_and(|version| !version.cmp_precedence(current).is_lt())
        && installation_kind(directory).is_some()
}

/// 仅登记带发行标记的 APMM Next。注册表不可写时继续启动，不改动其他安装的文件。
#[cfg(windows)]
pub fn remember_primary_install() {
    let Ok(exe) = std::env::current_exe() else {
        return;
    };
    let Some(directory) = exe.parent() else {
        return;
    };
    // 开发进程与隔离验收目录不能抢占用户的主位置。
    if cfg!(debug_assertions)
        || std::env::var_os("APMM_WORK_DIR")
            .filter(|root| Path::new(root).is_absolute())
            .is_some_and(|root| directory.starts_with(root))
    {
        return;
    }
    let Some(kind) = installation_kind(directory) else {
        return;
    };
    let Some(path) = install_path(directory) else {
        return;
    };
    let user = RegKey::predef(HKEY_CURRENT_USER);
    // 便携来源按目录分别保留，避免启动另一份更高版本后已迁入 MSI 的数据位置改变。
    if kind == "portable" {
        let Ok((data, _)) = user.create_subkey(PORTABLE_DATA_KEY) else {
            return;
        };
        if data.set_value(&path, &1u32).is_err() {
            return;
        }
    }
    let Ok((key, _)) = user.create_subkey(PRIMARY_KEY) else {
        return;
    };
    let version = env!("CARGO_PKG_VERSION");
    let Ok(current) = semver::Version::parse(version) else {
        return;
    };
    if let (Ok(previous), Ok(recorded)) = (
        key.get_value::<String, _>("InstallDir"),
        key.get_value::<String, _>("Version"),
    ) {
        if keep_primary(Path::new(&previous), &recorded, &current) {
            return;
        }
    }
    if key.set_value("InstallDir", &path).is_ok() {
        let _ = key.set_value("Version", &version);
    }
}

#[cfg(not(windows))]
pub fn remember_primary_install() {}

#[cfg(test)]
#[path = "../../test/rust/installation/tests.rs"]
mod tests;
