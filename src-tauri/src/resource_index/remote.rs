//! 独立资料清单的受信检查；清单与下载包分别校验，传输失败保留现有资料。
//! Modified by OpenAI - 2026-12-10。索引渠道独立于软件和插件版本。
use super::{install, types::ResourceIndexUpdate};
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Release {
    schema: u32,
    update: ResourceIndexUpdate,
}
pub(crate) fn allowed_url(value: &str) -> bool {
    let Ok(url) = reqwest::Url::parse(value) else {
        return false;
    };
    if !url.username().is_empty() || url.password().is_some() || url.fragment().is_some() {
        return false;
    }
    let path = url.path();
    (url.scheme() == "https"
        && matches!(url.host_str(), Some("cnb.cool"))
        && path.starts_with(
            "/astral-weird-egg/astral-party-mod-manager-assets/-/git/raw/main/resource-index/",
        ))
        || (url.scheme() == "https"
            && url.host_str() == Some("github.com")
            && path.starts_with("/a190141074/APMM-next/releases/"))
        || (cfg!(debug_assertions)
            && url.scheme() == "http"
            && matches!(url.host_str(), Some("127.0.0.1" | "localhost")))
}
pub(crate) fn validate_update(value: &ResourceIndexUpdate) -> Result<(), String> {
    if value.revision.is_empty()
        || value.revision.len() > 96
        || value.sequence == 0
        || value.sequence > (1u64 << 53) - 1
        || value.bytes == 0
        || value.bytes > install::MAX_ARCHIVE_BYTES
        || value.sha256.len() != 64
        || !value.sha256.bytes().all(|byte| byte.is_ascii_hexdigit())
        || !allowed_url(&value.url)
    {
        return Err("资源索引下载描述无效或来源不受信".into());
    }
    if value
        .summary
        .as_ref()
        .is_some_and(|summary| summary.len() > 4096)
    {
        return Err("资源索引更新摘要过长".into());
    }
    Ok(())
}
pub(crate) fn verified_release(
    raw: &[u8],
    signature: &[u8],
    public: &[u8; 32],
) -> Result<ResourceIndexUpdate, String> {
    install::verify_signed(raw, signature, public)?;
    let release: Release = serde_json::from_slice(raw).map_err(|_| "资源索引更新清单格式无效")?;
    if release.schema != 1 {
        return Err("资源索引更新清单格式不受支持".into());
    }
    validate_update(&release.update)?;
    Ok(release.update)
}
pub(crate) fn check(public: &[u8; 32]) -> Result<ResourceIndexUpdate, String> {
    let config: serde_json::Value =
        serde_json::from_str(include_str!("../../../config/resource-index.json"))
            .map_err(|_| "资源索引渠道配置无效")?;
    let mut urls = config["manifestUrls"]
        .as_array()
        .ok_or("资源索引更新源未配置")?
        .iter()
        .filter_map(|value| value.as_str().map(String::from))
        .collect::<Vec<_>>();
    if cfg!(debug_assertions) {
        if let Ok(value) = std::env::var("APMM_INDEX_MANIFEST_URL") {
            if allowed_url(&value) {
                urls = vec![value];
            }
        }
    }
    let mut errors = Vec::new();
    let mut updates = Vec::new();
    for url in urls {
        if !allowed_url(&url) {
            errors.push("更新源不受信".to_string());
            continue;
        }
        let result = (|| {
            let raw = crate::http_download(
                &url,
                128 * 1024,
                None,
                "resource-index",
                None,
                None,
                "检查资源索引更新",
            )?;
            let signature = crate::http_download(
                &format!("{url}.sig"),
                1024,
                None,
                "resource-index",
                None,
                None,
                "校验资源索引清单",
            )?;
            verified_release(&raw, &signature, public)
        })();
        match result {
            Ok(update) => updates.push(update),
            Err(error) => errors.push(error),
        }
    }
    updates.sort_by_key(|update| std::cmp::Reverse(update.sequence));
    if updates.len() > 1
        && updates[0].sequence == updates[1].sequence
        && (updates[0].revision != updates[1].revision || updates[0].sha256 != updates[1].sha256)
    {
        return Err("资源索引渠道同一修订内容不一致".into());
    }
    updates.into_iter().next().ok_or_else(|| {
        format!(
            "资源索引更新暂不可用，当前资料仍可使用：{}",
            errors.join("；")
        )
    })
}
