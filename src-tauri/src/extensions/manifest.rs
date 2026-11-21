//! 校验插件身份、清单结构与设置约束，导入和读取使用同一规则。
use super::types::{ExtensionBlock, ExtensionManifest, ExtensionSettingValue};
use std::collections::{BTreeMap, HashSet};

pub(super) const MANIFEST_MAX_BYTES: usize = 128 * 1024;
pub(super) const MAX_PLUGINS: usize = 64;
const MAX_PAGES: usize = 12;
const MAX_BLOCKS: usize = 32;
const MAX_SETTINGS: usize = 64;
const MAX_OPTIONS: usize = 24;
const MAX_VALUE_UNITS: usize = 256;

pub(super) fn valid_id(id: &str) -> bool {
    id.len() <= 112
        && !id.starts_with("apmm.")
        && id.contains('.')
        && id.split('.').all(valid_key)
        && id.split('.').next().is_some_and(|prefix| {
            !matches!(prefix, "aux" | "con" | "nul" | "prn")
                && !(prefix.len() == 4
                    && (prefix.starts_with("com") || prefix.starts_with("lpt"))
                    && prefix.as_bytes()[3].is_ascii_digit())
        })
}

fn valid_key(key: &str) -> bool {
    !key.is_empty()
        && key.len() <= 48
        && key.as_bytes()[0].is_ascii_lowercase()
        && !key.ends_with('-')
        && key
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

fn valid_text(text: &str, max: usize, multiline: bool) -> bool {
    text.encode_utf16().count() <= max
        && !text
            .chars()
            .any(|c| c.is_control() && !(multiline && matches!(c, '\n' | '\r' | '\t')))
}

fn required_text(text: &str, max: usize, multiline: bool, field: &str) -> Result<(), String> {
    if text.trim().is_empty() || !valid_text(text, max, multiline) {
        return Err(format!("{field}为空或超出文本限制"));
    }
    Ok(())
}

pub(super) fn parse(bytes: &[u8]) -> Result<ExtensionManifest, String> {
    let body = bytes.strip_prefix(b"\xef\xbb\xbf").unwrap_or(bytes);
    let manifest: ExtensionManifest =
        serde_json::from_slice(body).map_err(|error| format!("插件清单格式无效：{error}"))?;
    validate(&manifest)?;
    Ok(manifest)
}

/// 校验两个页面入口和所有字段，包括跨页面读取的前向引用。
fn validate(manifest: &ExtensionManifest) -> Result<(), String> {
    if manifest.api_version != 1 {
        return Err("此版本的 APMM 仅支持插件 API 1".into());
    }
    if !valid_id(&manifest.id) {
        return Err("插件 ID 必须是非保留的反向域名（小写英数和连字符）".into());
    }
    if manifest.version.len() > 64 || semver::Version::parse(&manifest.version).is_err() {
        return Err("插件版本必须是有效的 SemVer".into());
    }
    required_text(&manifest.name, 80, false, "插件名称")?;
    required_text(&manifest.author, 80, false, "作者")?;
    required_text(&manifest.description, 480, true, "插件介绍")?;

    if manifest.contributes.sidebar.is_empty() && manifest.contributes.settings.is_empty() {
        return Err("插件至少需要声明一个侧栏或设置页面".into());
    }
    let mut keys = HashSet::new();
    let mut references = Vec::new();
    for pages in [
        &manifest.contributes.sidebar,
        &manifest.contributes.settings,
    ] {
        if pages.len() > MAX_PAGES {
            return Err("单个区域的插件页面过多".into());
        }
        let mut seen = HashSet::new();
        for page in pages {
            if !valid_key(&page.id) || !seen.insert(&page.id) || page.blocks.len() > MAX_BLOCKS {
                return Err("插件页面 ID 无效、重复或组件数量超限".into());
            }
            required_text(&page.title, 64, false, "页面标题")?;
            if let Some(description) = &page.description {
                required_text(description, 480, true, "页面介绍")?;
            }
            for block in &page.blocks {
                match block {
                    ExtensionBlock::Paragraph { text } => {
                        required_text(text, 2000, true, "段落")?;
                    }
                    ExtensionBlock::Value { key, label } => {
                        required_text(label, 80, false, "显示标签")?;
                        references.push(key);
                    }
                    ExtensionBlock::Toggle { key, label, .. }
                    | ExtensionBlock::TextInput { key, label, .. }
                    | ExtensionBlock::Select { key, label, .. } => {
                        if !valid_key(key) || !keys.insert(key) || keys.len() > MAX_SETTINGS {
                            return Err("插件设置键无效、重复或数量超限".into());
                        }
                        required_text(label, 80, false, "控件标签")?;
                        if let ExtensionBlock::Select { options, .. } = block {
                            let mut values = HashSet::new();
                            if options.len() > MAX_OPTIONS {
                                return Err("插件下拉选项过多".into());
                            }
                            for option in options {
                                required_text(&option.label, 80, false, "选项标签")?;
                                required_text(&option.value, MAX_VALUE_UNITS, false, "选项值")?;
                                if !values.insert(&option.value) {
                                    return Err("插件下拉选项值重复".into());
                                }
                            }
                        }
                        let (_, value) = block.setting().expect("控件具有设置值");
                        if !block.accepts(&value) {
                            return Err(format!("插件设置 {key} 的默认值无效"));
                        }
                    }
                }
            }
        }
    }
    if references.into_iter().any(|key| !keys.contains(key)) {
        return Err("插件显示组件引用了未声明的设置键".into());
    }
    Ok(())
}

impl ExtensionBlock {
    fn setting(&self) -> Option<(&str, ExtensionSettingValue)> {
        match self {
            Self::Toggle {
                key, default_value, ..
            } => Some((key, ExtensionSettingValue::Bool(*default_value))),
            Self::TextInput {
                key, default_value, ..
            }
            | Self::Select {
                key, default_value, ..
            } => Some((key, ExtensionSettingValue::Text(default_value.clone()))),
            _ => None,
        }
    }

    pub(super) fn accepts(&self, value: &ExtensionSettingValue) -> bool {
        match (self, value) {
            (Self::Toggle { .. }, ExtensionSettingValue::Bool(_)) => true,
            (Self::TextInput { .. }, ExtensionSettingValue::Text(text)) => {
                valid_text(text, MAX_VALUE_UNITS, false)
            }
            (Self::Select { options, .. }, ExtensionSettingValue::Text(text)) => {
                options.iter().any(|option| option.value == *text)
            }
            _ => false,
        }
    }
}

impl ExtensionManifest {
    pub(super) fn fields(
        &self,
    ) -> impl Iterator<Item = (&str, ExtensionSettingValue, &ExtensionBlock)> {
        self.contributes
            .sidebar
            .iter()
            .chain(&self.contributes.settings)
            .flat_map(|page| &page.blocks)
            .filter_map(|block| block.setting().map(|(key, default)| (key, default, block)))
    }

    /// 用当前清单核对已保存的覆盖值，让升级后移除的选项回到新默认值。
    pub(super) fn resolved_settings(
        &self,
        overrides: &BTreeMap<String, ExtensionSettingValue>,
    ) -> BTreeMap<String, ExtensionSettingValue> {
        self.fields()
            .map(|(key, default, block)| {
                let value = overrides
                    .get(key)
                    .filter(|value| block.accepts(value))
                    .cloned()
                    .unwrap_or(default);
                (key.to_owned(), value)
            })
            .collect()
    }
}
