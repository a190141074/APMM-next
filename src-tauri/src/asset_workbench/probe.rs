//! 对签名资产工具进行有界只读探测；不启动扫描，也不继承用户终端。修改记录：2026-11-26。
use super::*;
use std::process::{Command, Stdio};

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
