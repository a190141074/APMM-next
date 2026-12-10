//! 导入会话只保存已验证分析及逐项处理事实，密码和解密凭据不进入持久记录。
use serde::{Deserialize, Serialize};
use serde_json::Value;
use ts_rs::TS;

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(
    export,
    rename = "ImportSessionItem",
    export_to = "../../src-ui/core/ipc/generated/"
)]
pub(crate) struct Item {
    pub id: String,
    #[ts(type = "Record<string, any>")]
    pub row: Value,
    pub selected: bool,
    pub phase: String,
    #[ts(
        type = "{ ok: boolean; duplicate?: boolean; file?: string; reason?: string; applyError?: string } | null"
    )]
    pub result: Option<Value>,
}
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(
    export,
    rename = "ImportSession",
    export_to = "../../src-ui/core/ipc/generated/"
)]
pub(crate) struct Session {
    pub schema: u32,
    #[serde(default)]
    pub catalog_revision: Option<String>,
    pub id: String,
    pub queue_id: Option<String>,
    #[ts(type = "number")]
    pub revision: u64,
    #[ts(type = "number | null")]
    pub accepted_revision: Option<u64>,
    pub state: String,
    #[ts(type = "number")]
    pub created_at: u64,
    pub game_root: String,
    pub game_identity: String,
    pub items: Vec<Item>,
    pub apply: bool,
    pub drop_mode: bool,
}
/// 恢复提示只随即时响应返回，不把认证状态或密码加入持久会话。
#[derive(Serialize, TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, export_to = "../../src-ui/core/ipc/generated/")]
pub(crate) struct ImportSessionResume {
    #[serde(flatten)]
    #[ts(flatten)]
    pub session: Session,
    pub package_sources: Vec<String>,
    pub password_required: bool,
}
#[derive(Debug, Clone, Serialize, Deserialize, TS)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
#[ts(
    export,
    rename = "ImportDecision",
    export_to = "../../src-ui/core/ipc/generated/"
)]
pub(crate) struct Decision {
    pub id: String,
    pub selected: bool,
    #[ts(type = "Record<string, unknown> | null")]
    pub target: Option<Value>,
}
impl Session {
    /// 审查以当前分析版本为准；先验证全部决定，再一次发布，拒绝旧窗口与完成条目的改写。
    pub fn review(
        &mut self,
        revision: u64,
        decisions: Vec<Decision>,
        apply: bool,
        accept: bool,
    ) -> Result<(), String> {
        let _catalog = self
            .catalog_revision
            .as_deref()
            .map(crate::resource_index::pin_revision)
            .transpose()?;
        if revision != self.revision || !matches!(self.state.as_str(), "review" | "interrupted") {
            return Err("审查已过期或正在提交，请重新打开当前会话".into());
        }
        if decisions.len() != self.items.len() {
            return Err("审查项数量不完整".into());
        }
        let decisions = decisions
            .into_iter()
            .map(|d| (d.id.clone(), d))
            .collect::<std::collections::HashMap<_, _>>();
        if decisions.len() != self.items.len() {
            return Err("审查包含重复条目".into());
        }
        let mut items = self.items.clone();
        for item in &mut items {
            let choice = decisions.get(&item.id).ok_or("审查项身份不匹配")?;
            let old_target = item
                .row
                .get("target")
                .filter(|value| value.is_object())
                .cloned();
            if item.phase == "completed"
                && (choice.target != old_target || choice.selected != item.selected)
            {
                return Err("已完成条目不能被重新归属或再次导入".into());
            }
            if choice.selected && item.row["status"] == "error" {
                return Err("存在无法校验的所选文件，请先重新识别".into());
            }
            if choice.target != old_target {
                if item.row.get("path").and_then(Value::as_str).is_none() {
                    return Err("加密包槽位不能通过图片归属改写".into());
                }
                let parsed = crate::image_import::parsed_target(
                    item.row["meta"]["sourceName"].as_str().unwrap_or(""),
                    item.row["hash"].as_str().ok_or("图片摘要缺失")?,
                    choice.target.as_ref(),
                )?;
                item.row["target"] = choice.target.clone().unwrap_or(Value::Null);
                item.row["meta"]["entityId"] = Value::String(parsed.hero_id);
                item.row["meta"]["sectionKey"] = Value::String(parsed.section_key);
                item.row["meta"]["canonical"] = Value::String(parsed.canonical);
            }
            item.selected = choice.selected;
        }
        let next = self.revision.checked_add(1).ok_or("会话版本已达上限")?;
        self.items = items;
        self.apply = apply;
        self.state = "review".into();
        self.revision = next;
        self.accepted_revision = accept.then_some(self.revision);
        Ok(())
    }
    /// 提交必须拥有当前版本的人工接受；持久状态在写入前推进，重复请求被拒绝。
    pub fn begin_commit(&mut self, revision: u64) -> Result<(), String> {
        if self.state != "review"
            || self.revision != revision
            || self.accepted_revision != Some(revision)
        {
            return Err("导入建议尚未确认或已变化，请重新审查".into());
        }
        if !self
            .items
            .iter()
            .any(|item| item.selected && item.phase != "completed")
        {
            return Err("没有待提交的所选条目".into());
        }
        self.state = "committing".into();
        Ok(())
    }
}
