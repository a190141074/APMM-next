//! 对签名资产工具进行有界只读探测；不启动扫描，也不继承用户终端。修改记录：2026-11-26。
//! Modified by OpenAI - 2026-12-10。公共目录以受控只读快照进入子进程。
use super::*;
use std::process::{Command, Stdio};

pub(crate) fn supports_catalog_snapshot(value: &Value) -> bool {
    value["catalogSnapshot"] == 1
}

/// 子进程结果必须标记请求固定的公共目录修订，迟到或旧格式结果不得作为新目录成果。
pub(crate) fn validate_catalog_revision(revision: &str, result: &Value) -> Result<(), String> {
    if result["catalogRevision"].as_str() != Some(revision) {
        return Err("资产工具返回的公共目录修订与本次请求不一致，请刷新后重试。".into());
    }
    Ok(())
}

/// 宿主自行写入分类和身份投影，不将用户提供的路径或额外字段塞入原有请求协议。
pub(crate) struct CatalogRequest {
    directory: PathBuf,
    pub path: PathBuf,
    pub revision: String,
    writable_permissions: std::fs::Permissions,
}

impl CatalogRequest {
    pub fn current() -> Result<Self, String> {
        Self::create(crate::resource_index::plugin_projection())
    }

    fn create(projection: Value) -> Result<Self, String> {
        let revision = projection["catalogRevision"]
            .as_str()
            .filter(|value| !value.is_empty())
            .ok_or("公共目录投影缺少修订")?
            .to_owned();
        if projection["schemaVersion"] != 1 {
            return Err("公共目录投影格式不受支持".into());
        }
        let directory = crate::staging::create("asset-catalog")?;
        let path = directory.join("catalog.json");
        let result = (|| {
            crate::portable_update::write_json(&path, &projection)?;
            let writable = std::fs::metadata(&path)
                .map_err(|error| error.to_string())?
                .permissions();
            let mut readonly = writable.clone();
            readonly.set_readonly(true);
            std::fs::set_permissions(&path, readonly).map_err(|error| error.to_string())?;
            Ok::<_, String>(writable)
        })();
        match result {
            Ok(writable_permissions) => Ok(Self {
                directory,
                path,
                revision,
                writable_permissions,
            }),
            Err(error) => {
                let _ = crate::staging::remove(&directory);
                Err(error)
            }
        }
    }

    pub fn bind(&self, command: &mut Command) {
        command.env("APMM_CATALOG_SNAPSHOT", &self.path);
    }

    pub fn validate_result(&self, result: &Value) -> Result<(), String> {
        validate_catalog_revision(&self.revision, result)
    }
}

impl Drop for CatalogRequest {
    fn drop(&mut self) {
        // Windows 不删除只读文件；仅恢复本对象自己创建文件的权限，再走暂存白名单清理。
        let _ = std::fs::set_permissions(&self.path, self.writable_permissions.clone());
        let _ = crate::staging::remove(&self.directory);
    }
}

#[cfg(test)]
#[path = "../../../test/rust/asset_workbench/catalog_snapshot.rs"]
mod catalog_snapshot_tests;

pub(crate) fn supports_workbench(value: &Value) -> bool {
    value["workbench"] == 1
        && value["commands"].as_array().is_some_and(|commands| {
            ["scan", "extract-selection"].iter().all(|name| {
                commands
                    .iter()
                    .any(|command| command.as_str() == Some(name))
            })
        })
}

pub(crate) fn supports_scoped(value: &Value) -> bool {
    value["scopedSelection"] == 1
        && value["commands"].as_array().is_some_and(|commands| {
            ["prepare-selection", "extract-scope"].iter().all(|name| {
                commands
                    .iter()
                    .any(|command| command.as_str() == Some(name))
            })
        })
}

pub(crate) fn capture(mut command: Command) -> Result<Value, String> {
    command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x08000000);
    }
    let mut child = command
        .spawn()
        .map_err(|e| format!("资产工具探测启动失败：{e}"))?;
    let output = child.stdout.take().ok_or("资产工具探测通道不可用")?;
    let reader = std::thread::spawn(move || {
        let mut bytes = Vec::new();
        output
            .take(2 * 1024 * 1024 + 1)
            .read_to_end(&mut bytes)
            .map(|_| bytes)
    });
    let started = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) => {}
            Err(error) => {
                let _ = child.kill();
                let _ = child.wait();
                let _ = reader.join();
                return Err(error.to_string());
            }
        }
        if started.elapsed() > Duration::from_secs(15) {
            let _ = child.kill();
            let _ = child.wait();
            let _ = reader.join();
            return Err("资产工具只读检查超时，请等待当前任务结束后重试".into());
        }
        std::thread::sleep(Duration::from_millis(50));
    };
    let bytes = reader
        .join()
        .map_err(|_| "资产工具检查线程失败")?
        .map_err(|e| e.to_string())?;
    if bytes.len() > 2 * 1024 * 1024 {
        return Err("资产工具检查响应过大".into());
    }
    let result: Value =
        serde_json::from_slice(&bytes).map_err(|_| "资产工具尚不支持工作台，请更新插件")?;
    if !status.success() || result["status"] != "ok" {
        return Err(result["message"]
            .as_str()
            .unwrap_or("资产工具只读检查失败")
            .into());
    }
    Ok(result)
}

/// 请求文件位于本轮专用暂存目录，并在子进程结束后释放，不接受调用方提供请求路径。
pub(crate) struct SelectionRequest {
    directory: PathBuf,
    pub path: PathBuf,
}
impl SelectionRequest {
    pub fn scoped(args: &Value) -> Result<Self, String> {
        let request = super::scope::request(args, &load_library())?;
        let directory = crate::staging::create("asset-scope")?;
        let path = directory.join("request.json");
        if let Err(error) = crate::portable_update::write_json(&path, &request) {
            let _ = crate::staging::remove(&directory);
            return Err(error);
        }
        Ok(Self { directory, path })
    }
    pub fn create(args: &Value) -> Result<Self, String> {
        let index = load_index(&root())?;
        if args["catalogFingerprint"].as_str() != Some(index.catalog_fingerprint.as_str())
            || index.scanned_at == 0
        {
            return Err("资产清单已变化，请重新扫描并选择".into());
        }
        let ids: Vec<String> =
            serde_json::from_value(args["ids"].clone()).map_err(|_| "缺少提取选择")?;
        let selected = resolve_index(index, &[], &ids, &load_library())?;
        if selected.ids.is_empty() {
            return Err("请选择要提取的图片".into());
        }
        let directory = crate::staging::create("asset-selection")?;
        let path = directory.join("request.json");
        if let Err(error) = crate::portable_update::write_json(&path, &selected) {
            let _ = crate::staging::remove(&directory);
            return Err(error);
        }
        Ok(Self { directory, path })
    }
}
impl Drop for SelectionRequest {
    fn drop(&mut self) {
        let _ = crate::staging::remove(&self.directory);
    }
}
