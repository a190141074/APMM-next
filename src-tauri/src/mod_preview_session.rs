//! 用途：原子发布离线原版、临时候选或实际应用来源的场景快照。
use crate::{
    mod_preview_cache as cache, mod_preview_inventory as inventory,
    mod_preview_resources as resources,
    mod_preview_source::{self as source, PreviewSource},
};
use serde_json::{json, Value};
use std::{
    path::Path,
    sync::atomic::{AtomicBool, Ordering},
    time::{SystemTime, UNIX_EPOCH},
};

/// 功能：兼容已有实际目录核心验证入口。入参：场景、原图目录、库、索引、缓存根及取消标志。返回：会话摘要。异常：来源或发布失败。
pub(crate) fn prepare_at(
    scene: &Value,
    base: &Path,
    library: &Path,
    catalog: &Value,
    output: &Path,
    cancel: &AtomicBool,
) -> Result<Value, String> {
    prepare_source_at(
        scene,
        base,
        library,
        catalog,
        output,
        cancel,
        &PreviewSource::Applied,
    )
}

/// 功能：固定明确选择的预览来源并原子发布，不修改库或游戏。入参：场景、原图目录、库、索引、缓存根、取消标志及来源。返回：快照摘要。异常：取消、来源变化或写入失败。
pub(crate) fn prepare_source_at(
    scene: &Value,
    base: &Path,
    library: &Path,
    catalog: &Value,
    output: &Path,
    cancel: &AtomicBool,
    selected: &PreviewSource,
) -> Result<Value, String> {
    let check = || {
        if cancel.load(Ordering::Acquire) {
            Err("Mod 预览已取消".into())
        } else {
            Ok(())
        }
    };
    for attempt in 0..2 {
        check()?;
        let id = uuid::Uuid::new_v4().simple().to_string()[..20].to_string();
        let pending = cache::begin(output, &id)?;
        let result: Result<Value, String> = (|| {
            let mut captured = source::capture(selected, library, scene, catalog, &check)?;
            let (overrides, observations) = resources::prepare_source(
                scene,
                &captured.library,
                &captured.index,
                &pending,
                &check,
                matches!(selected, PreviewSource::Applied),
            )?;
            captured.snapshot["capturedAt"] = json!(SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .map_err(|e| e.to_string())?
                .as_millis() as u64);
            let session = json!({"schema":"apmm.mod-preview", "schema_version":1, "id":id, "sourceSceneId":scene["id"], "scene":scene,
                "pluginInstallId":base.file_name().and_then(|name|name.to_str()).filter(|name|crate::ui_preview_plugin::valid_install_id(name)),
                "overrides":overrides, "observations":observations,
                "inventory":inventory::inventory(&captured.index,&captured.unknown,Some(scene),&observations,catalog), "snapshot":captured.snapshot});
            cache::write(base, &pending, &session).map_err(|e| format!("复制官方资源失败：{e}"))?;
            source::verify(&captured, library, &observations, &check)?;
            let destination =
                cache::publish(output, &pending, &id).map_err(|e| format!("发布快照失败：{e}"))?;
            Ok(
                json!({"status":"ok","sessionId":id,"basePath":destination,"sceneId":scene["id"],"sourceKind":session["snapshot"]["sourceKind"]}),
            )
        })();
        if result.is_err() {
            let _ = cache::remove_owned(output, &pending);
        }
        match result {
            Err(ref error) if attempt == 0 && error.contains("来源变化") => continue,
            other => return other,
        }
    }
    Err("预览来源连续变化，未发布快照".into())
}
