//! 保存任务历史和可重试参数；密码只留在当前进程，重启后不恢复包队列。
//! Modified by OpenAI - 2026-12-09。相似清理的扫描凭据只在当前进程有效，重启后必须重新审查。
use crate::dto::TaskSnapshot;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::Path;

#[derive(Serialize, Deserialize)]
pub struct Record {
    pub snapshot: TaskSnapshot,
    pub args: Option<Value>,
}

pub fn retry_args(kind: &str, args: &Value) -> Option<Value> {
    fn contains_secret(v: &Value) -> bool {
        match v {
            Value::Object(fields) => fields.iter().any(|(key, value)| {
                ["password", "credential", "authorization", "token", "secret"]
                    .iter()
                    .any(|word| key.to_ascii_lowercase().contains(word))
                    || contains_secret(value)
            }),
            Value::Array(values) => values.iter().any(contains_secret),
            _ => false,
        }
    }
    if matches!(kind, "package-commit" | "candidate-similarity-clean") || contains_secret(args) {
        None
    } else {
        Some(args.clone())
    }
}

pub fn load(path: &Path) -> Result<Vec<Record>, String> {
    if !path.exists() {
        return Ok(vec![]);
    }
    let mut records: Vec<Record> =
        serde_json::from_slice(&std::fs::read(path).map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
    for record in &mut records {
        if record.snapshot.kind == "candidate-similarity-clean" {
            record.args = None;
        }
        let s = &mut record.snapshot;
        if matches!(s.status.as_str(), "queued" | "running") {
            s.status = "failed".into();
            s.phase = "interrupted".into();
            s.message = "程序在任务结束前退出。确认来源仍有效后重试。".into();
            s.revision = s.revision.saturating_add(1);
        }
        s.can_cancel = false;
        s.can_retry =
            record.args.is_some() && matches!(s.status.as_str(), "failed" | "cancelled" | "paused");
        if !s.can_retry && matches!(s.status.as_str(), "failed" | "cancelled" | "paused") {
            s.message
                .push_str(if s.kind == "candidate-similarity-clean" {
                    " 请重新手动扫描并审查候选，历史清理选择不能直接重试。"
                } else {
                    " 请重新打开导入或导出窗口；密码和临时队列不会保存到历史。"
                });
        }
    }
    Ok(records)
}

#[cfg(test)]
#[path = "../../test/rust/task_history/tests.rs"]
mod tests;
