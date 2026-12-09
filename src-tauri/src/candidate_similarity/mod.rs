//! 玩家主动发起的同槽相似查重；扫描只读，清理复用候选回收事务。
//! Modified by OpenAI - 2026-12-09
mod clean;
mod fingerprint;
mod groups;
mod scan;
mod store;
mod types;
use crate::{management_types::ResourceSlot, *};
pub(crate) use clean::clean_task;
use serde_json::{json, Value};
use tauri::Manager;
pub(crate) use types::{SimilarityCandidate, SimilarityGroup, SimilarityPage};

/// 扫描使用独立只读通道；取消、进度和完成始终绑定传入任务编号。
pub(crate) fn scan_task(
    app: &tauri::AppHandle,
    task_id: &str,
    category: Option<String>,
    cancel: &AtomicBool,
) -> Result<Value, String> {
    let state = app.state::<AppState>();
    let data = data_dir();
    let lib = {
        let _guard = state.mutation.lock().map_err(|_| "库写入锁不可用")?;
        store::read_library_at(&data)?
    };
    let vault = data.join("vault");
    if !vault.is_dir() {
        return Err("资源库尚无 Vault，请先导入候选图片".into());
    }
    let mut last = std::time::Instant::now() - Duration::from_secs(1);
    let record = scan::scan_at(
        &data,
        &vault,
        &lib,
        category.as_deref(),
        cancel,
        |phase, done, total| {
            if done == total || last.elapsed() >= Duration::from_millis(100) {
                let message = if phase == "compare" {
                    "正在比较同槽图片"
                } else {
                    "正在读取候选并计算图像指纹"
                };
                app.state::<crate::tasks::TaskManager>().update(
                    app,
                    task_id,
                    phase,
                    message,
                    done as f64,
                    Some(total as f64),
                );
                last = std::time::Instant::now();
            }
        },
    )?;
    let record = store::insert(record)?;
    Ok(
        json!({"scanId":record.id,"scanned":record.scanned,"cached":record.cached,"skipped":record.skipped.len(),
        "status":if cancel.load(Ordering::Acquire) { "cancelled" } else { "completed" }}),
    )
}

/// 仅投影既有比较结果，并按当前资源库重新读取保护状态；分页不会重新解码图片。
#[tauri::command(rename_all = "camelCase")]
pub(crate) async fn candidate_similarity_results(
    scan_id: String,
    threshold: f64,
    offset: usize,
    limit: usize,
    app: tauri::AppHandle,
) -> Result<SimilarityPage, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let record = store::get(&scan_id, &data_dir())?;
        let state = app.state::<AppState>();
        let lib = {
            let _guard = state.mutation.lock().map_err(|_| "库写入锁不可用")?;
            store::read_library_at(&record.data)?
        };
        groups::page(&record, &lib, threshold, offset, limit)
    })
    .await
    .map_err(|error| format!("读取查重结果失败：{error}"))?
}
#[cfg(test)]
#[path = "../../../test/rust/candidate_similarity/tests.rs"]
mod tests;
#[cfg(test)]
#[path = "../../../test/rust/candidate_similarity/workflow_tests.rs"]
mod workflow_tests;
