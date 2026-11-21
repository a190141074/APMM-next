//! 供插件作者和桌面前端使用的声明式界面契约。
use serde::{Deserialize, Serialize};
use ts_rs::TS;

#[derive(Clone, Debug, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub(crate) struct ExtensionManifest {
    #[ts(type = "1")]
    pub api_version: u32,
    pub id: String,
    pub name: String,
    pub author: String,
    pub description: String,
    pub version: String,
    pub contributes: ExtensionContributions,
}

#[derive(Clone, Debug, Deserialize, Serialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub(crate) struct ExtensionContributions {
    #[serde(default)]
    pub sidebar: Vec<ExtensionPage>,
    #[serde(default)]
    pub settings: Vec<ExtensionPage>,
}

#[derive(Clone, Debug, Deserialize, Serialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub(crate) struct ExtensionPage {
    pub id: String,
    pub title: String,
    #[ts(optional = nullable)]
    pub description: Option<String>,
    #[ts(optional = nullable)]
    pub icon: Option<ExtensionIcon>,
    pub blocks: Vec<ExtensionBlock>,
}

#[derive(Clone, Debug, Deserialize, Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub(crate) enum ExtensionIcon {
    Puzzle,
    Panels,
    Settings,
    Wrench,
}

#[derive(Clone, Debug, Deserialize, Serialize, TS)]
#[serde(tag = "kind", rename_all = "camelCase")]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub(crate) enum ExtensionBlock {
    Paragraph {
        text: String,
    },
    Toggle {
        key: String,
        label: String,
        #[serde(rename = "defaultValue")]
        default_value: bool,
    },
    TextInput {
        key: String,
        label: String,
        #[serde(rename = "defaultValue")]
        default_value: String,
    },
    Select {
        key: String,
        label: String,
        #[serde(rename = "defaultValue")]
        default_value: String,
        options: Vec<ExtensionOption>,
    },
    Value {
        key: String,
        label: String,
    },
}

#[derive(Clone, Debug, Deserialize, Serialize, TS)]
#[serde(deny_unknown_fields)]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub(crate) struct ExtensionOption {
    pub value: String,
    pub label: String,
}

#[derive(Clone, Debug, Deserialize, Serialize, PartialEq, Eq, TS)]
#[serde(untagged)]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub(crate) enum ExtensionSettingValue {
    Bool(bool),
    Text(String),
}
