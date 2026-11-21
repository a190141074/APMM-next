//! 持久化已安装的插件清单和各插件设置，更新后仅读取仍符合清单的设置。
use super::manifest::{parse, valid_id, MANIFEST_MAX_BYTES, MAX_PLUGINS};
use super::types::{ExtensionManifest, ExtensionSettingValue};
use std::collections::BTreeMap;
use std::fs;
use std::io::{ErrorKind, Read};
use std::path::{Path, PathBuf};

pub(super) type Settings = BTreeMap<String, ExtensionSettingValue>;
const PACKAGE_SUFFIX: &str = ".apmm-plugin.json";

pub(super) struct ExtensionStore {
    root: PathBuf,
}

impl ExtensionStore {
    pub(super) fn new(root: PathBuf) -> Self {
        Self { root }
    }

    /// 只公开完整且合法的当前清单。坏文件留在本地供修复，不影响别的插件。
    pub(super) fn list(&self) -> Result<Vec<ExtensionManifest>, String> {
        let mut installed: Vec<_> = self
            .installed_ids()?
            .into_iter()
            .filter_map(|id| self.read_manifest(&id).ok())
            .collect();
        installed.sort_unstable_by(|a, b| a.id.cmp(&b.id));
        Ok(installed)
    }

    /// 校验新清单及其落盘大小，再原子替换该插件的当前版本。
    pub(super) fn install(&self, path: &Path) -> Result<ExtensionManifest, String> {
        if !path
            .file_name()
            .and_then(|name| name.to_str())
            .is_some_and(|name| name.to_ascii_lowercase().ends_with(PACKAGE_SUFFIX))
        {
            return Err("请选择 .apmm-plugin.json 插件文件".into());
        }
        let raw = read_plain_file(path)?.ok_or("未找到插件文件")?;
        let manifest = parse(&raw)?;
        let ids = self.installed_ids()?;
        if ids.len() >= MAX_PLUGINS && !ids.contains(&manifest.id) {
            return Err(format!("最多可安装 {MAX_PLUGINS} 个第三方插件"));
        }
        let destination = self.file("installed", &manifest.id)?;
        let encoded = serde_json::to_vec(&manifest).map_err(|error| error.to_string())?;
        if encoded.len() > MANIFEST_MAX_BYTES {
            return Err("插件清单超出大小限制".into());
        }
        crate::file_verification::write_cache(&destination, &manifest)?;
        Ok(manifest)
    }

    /// 删除当前清单，保留同一插件重装时可恢复的设置。
    pub(super) fn uninstall(&self, id: &str) -> Result<(), String> {
        let path = self.file("installed", id)?;
        plain_metadata(&path, false)?.ok_or("插件未安装")?;
        fs::remove_file(path).map_err(|error| format!("卸载插件失败：{error}"))
    }

    pub(super) fn settings(&self, id: &str) -> Result<Settings, String> {
        let manifest = self.read_manifest(id)?;
        Ok(manifest.resolved_settings(&self.read_overrides(id)?))
    }

    /// 只能写入当前插件明确声明的设置，保存后返回整组有效值。
    pub(super) fn save_setting(
        &self,
        id: &str,
        key: &str,
        value: ExtensionSettingValue,
    ) -> Result<Settings, String> {
        let manifest = self.read_manifest(id)?;
        let (_, _, field) = manifest
            .fields()
            .find(|(name, _, _)| *name == key)
            .ok_or("此插件未声明该设置")?;
        if !field.accepts(&value) {
            return Err("设置值不符合当前插件的约束".into());
        }
        let mut overrides = self.read_overrides(id)?;
        // 使用当前版本仍可接受的覆盖值，防止长期升级后积累废弃字段。
        overrides.retain(|saved_key, saved_value| {
            manifest
                .fields()
                .any(|(name, _, field)| name == saved_key && field.accepts(saved_value))
        });
        overrides.insert(key.to_owned(), value);
        crate::file_verification::write_cache(&self.file("settings", id)?, &overrides)?;
        Ok(manifest.resolved_settings(&overrides))
    }

    fn installed_ids(&self) -> Result<Vec<String>, String> {
        let directory = self.directory("installed")?;
        let entries = match fs::read_dir(directory) {
            Ok(entries) => entries,
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
            Err(error) => return Err(format!("无法读取已安装插件：{error}")),
        };
        let mut ids = Vec::new();
        for entry in entries {
            let name = entry.map_err(|error| error.to_string())?.file_name();
            let Some(id) = name
                .to_str()
                .and_then(|name| name.strip_suffix(".json"))
                .filter(|id| valid_id(id))
            else {
                continue;
            };
            ids.push(id.to_owned());
            if ids.len() > MAX_PLUGINS {
                return Err("已安装插件数量超出限制".into());
            }
        }
        Ok(ids)
    }

    fn directory(&self, name: &str) -> Result<PathBuf, String> {
        // 数据根由宿主选定，禁止插件目录和文件指向该根以外的位置。
        if let Some(parent) = self.root.parent() {
            plain_metadata(parent, true)?;
        }
        plain_metadata(&self.root, true)?;
        let directory = self.root.join(name);
        plain_metadata(&directory, true)?;
        Ok(directory)
    }

    fn file(&self, directory: &str, id: &str) -> Result<PathBuf, String> {
        if !valid_id(id) {
            return Err("插件 ID 无效".into());
        }
        let path = self.directory(directory)?.join(format!("{id}.json"));
        plain_metadata(&path, false)?;
        Ok(path)
    }

    fn read_manifest(&self, id: &str) -> Result<ExtensionManifest, String> {
        let raw = read_plain_file(&self.file("installed", id)?)?.ok_or("插件未安装")?;
        let manifest = parse(&raw)?;
        if manifest.id != id {
            return Err("插件文件名与清单 ID 不一致".into());
        }
        Ok(manifest)
    }

    fn read_overrides(&self, id: &str) -> Result<Settings, String> {
        match read_plain_file(&self.file("settings", id)?)? {
            None => Ok(Settings::new()),
            Some(raw) => match serde_json::from_slice(&raw) {
                Ok(overrides) => Ok(overrides),
                Err(_) => {
                    // 设置内容损坏时回退到默认值，后续保存会用合法值重写该文件。
                    Ok(Settings::new())
                }
            },
        }
    }
}

fn plain_metadata(path: &Path, directory: bool) -> Result<Option<fs::Metadata>, String> {
    let metadata = match fs::symlink_metadata(path) {
        Ok(metadata) => metadata,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(format!("无法读取插件文件信息：{error}")),
    };
    let linked = metadata.file_type().is_symlink();
    #[cfg(windows)]
    let linked = {
        use std::os::windows::fs::MetadataExt;
        linked || metadata.file_attributes() & 0x400 != 0
    };
    if linked
        || if directory {
            !metadata.is_dir()
        } else {
            !metadata.is_file()
        }
    {
        return Err("插件文件或目录类型无效".into());
    }
    Ok(Some(metadata))
}

fn read_plain_file(path: &Path) -> Result<Option<Vec<u8>>, String> {
    let Some(metadata) = plain_metadata(path, false)? else {
        return Ok(None);
    };
    if metadata.len() > MANIFEST_MAX_BYTES as u64 {
        return Err("插件文件超出大小限制".into());
    }
    let mut bytes = Vec::with_capacity(metadata.len() as usize);
    fs::File::open(path)
        .and_then(|file| {
            file.take(MANIFEST_MAX_BYTES as u64 + 1)
                .read_to_end(&mut bytes)
        })
        .map_err(|error| format!("读取插件文件失败：{error}"))?;
    if bytes.len() > MANIFEST_MAX_BYTES {
        return Err("插件文件超出大小限制".into());
    }
    Ok(Some(bytes))
}
