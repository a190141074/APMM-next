//! 前端日志入口的脱敏与长度防线，不改变其他领域日志的调用契约。

use regex::{Captures, Regex};
use std::sync::OnceLock;

const INPUT_LIMIT: usize = 65536;
const TRUNCATED: &str = "[Truncated]";
const REDACTED: &str = "[REDACTED]";

struct Patterns {
    url: Regex,
    query: Regex,
    authorization: Regex,
    field: Regex,
    unicode: Regex,
    escape: Regex,
}

fn patterns() -> &'static Patterns {
    static VALUE: OnceLock<Patterns> = OnceLock::new();
    VALUE.get_or_init(|| Patterns {
        url: Regex::new(r"(?i)(\b[a-z][a-z0-9+.-]{0,24}://)[^\s/@]+@").expect("诊断 URL 正则有效"),
        query: Regex::new(r#"([?&#])([^=&#\s]+)=([^&#\s"']*)"#).expect("诊断查询正则有效"),
        authorization: Regex::new(r#"(?i)(["']?\b(?:proxy[-_ ]?)?authorization["']?\s*[:=]\s*)(?:"(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?|[^,;}\r\n]*)"#).expect("诊断请求头正则有效"),
        field: Regex::new(r#"(?i)(["']?\b(?:password|passwd|pwd|[a-z0-9_-]{0,96}(?:token|secret|credential|cookie)|api[-_ ]?key|access[-_ ]?key|private[-_ ]?key|signing[-_ ]?key)["']?\s*[:=]\s*)(?:"(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?|[^,;&}\]\r\n]*)"#).expect("诊断字段正则有效"),
        unicode: Regex::new(r"\\u([0-9a-fA-F]{4})").expect("诊断 Unicode 正则有效"),
        escape: Regex::new(r#"\\(["'\\/])"#).expect("诊断转义正则有效"),
    })
}

fn prefix(text: &str, bytes: usize) -> &str {
    let mut end = bytes.min(text.len());
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    &text[..end]
}

fn limited(text: String, bytes: usize) -> String {
    if text.len() <= bytes {
        return text;
    }
    if bytes < TRUNCATED.len() {
        return prefix(TRUNCATED, bytes).to_owned();
    }
    format!("{}{}", prefix(&text, bytes - TRUNCATED.len()), TRUNCATED)
}

fn secret_key(key: &str) -> bool {
    let mut decoded = key.to_owned();
    // 查询键仅做 ASCII 百分号解码；非 ASCII 不属于这里识别的凭据字段。
    for _ in 0..3 {
        let bytes = decoded.as_bytes();
        let mut next = String::new();
        let mut index = 0;
        while index < bytes.len() {
            if bytes[index] == b'%'
                && index + 2 < bytes.len()
                && bytes[index + 1].is_ascii_hexdigit()
                && bytes[index + 2].is_ascii_hexdigit()
            {
                if let Ok(value) = u8::from_str_radix(&decoded[index + 1..index + 3], 16) {
                    next.push(value as char);
                    index += 3;
                    continue;
                }
            }
            let ch = decoded[index..].chars().next().expect("索引位于字符边界");
            next.push(ch);
            index += ch.len_utf8();
        }
        if next == decoded {
            break;
        }
        decoded = next;
    }
    let normalized: String = decoded
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .flat_map(char::to_lowercase)
        .collect();
    [
        "password",
        "passwd",
        "pwd",
        "token",
        "secret",
        "authorization",
        "cookie",
        "credential",
        "privatekey",
        "apikey",
        "accesskey",
        "signingkey",
    ]
    .iter()
    .any(|key| normalized.contains(key))
}

fn redact_layer(text: &str) -> String {
    let re = patterns();
    let text = re.url.replace_all(text, |caps: &Captures<'_>| {
        format!("{}{REDACTED}@", &caps[1])
    });
    let text = re.query.replace_all(&text, |caps: &Captures<'_>| {
        if secret_key(&caps[2]) {
            format!("{}{}={REDACTED}", &caps[1], &caps[2])
        } else {
            caps[0].to_owned()
        }
    });
    let text = re.authorization.replace_all(&text, |caps: &Captures<'_>| {
        format!("{}\"{REDACTED}\"", &caps[1])
    });
    re.field
        .replace_all(&text, |caps: &Captures<'_>| {
            format!("{}\"{REDACTED}\"", &caps[1])
        })
        .into_owned()
}

/// 只供前端错误命令使用；在落盘前再次遮盖凭据并限制 UTF-8 字节数。
pub(crate) fn frontend_text(text: &str, max_bytes: usize) -> String {
    let mut safe = prefix(text, INPUT_LIMIT).to_owned();
    let re = patterns();
    for _ in 0..16 {
        safe = redact_layer(&safe);
        let unicode = re.unicode.replace_all(&safe, |caps: &Captures<'_>| {
            u32::from_str_radix(&caps[1], 16)
                .ok()
                .and_then(char::from_u32)
                .map(|ch| ch.to_string())
                .unwrap_or_else(|| caps[0].to_owned())
        });
        let decoded = re.escape.replace_all(&unicode, "$1").into_owned();
        if decoded == safe {
            break;
        }
        safe = decoded;
    }
    safe = redact_layer(&safe);
    if text.len() > INPUT_LIMIT {
        safe.push_str(TRUNCATED);
    }
    limited(safe, max_bytes)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn diagnostic_redaction_removes_nested_json_url_and_authorization_secrets() {
        let inner =
            serde_json::json!({"password": "prefix\"tail-secret", "access_token": "token-secret"})
                .to_string();
        let nested = serde_json::json!({"payload": inner}).to_string();
        let text = format!("failed {nested}\nhttps://user:pass@example.test/?api%5fkey=query-secret&item=42\nAuthorization: Bearer auth-secret");
        let safe = frontend_text(&text, 16384);
        for secret in [
            "prefix",
            "tail-secret",
            "token-secret",
            "user:pass",
            "query-secret",
            "auth-secret",
        ] {
            assert!(!safe.contains(secret), "秘密没有遮盖：{secret}");
        }
        assert!(safe.contains("item=42"));
        assert!(safe.contains("failed"));
    }

    #[test]
    fn diagnostic_redaction_caps_utf8_and_handles_truncated_secret_values() {
        let text = format!("password=\"{}", "秘密".repeat(100000));
        let safe = frontend_text(&text, 256);
        assert!(safe.len() <= 256);
        assert!(!safe.contains("秘密"));
        assert!(safe.contains("Truncated"));
        let unicode = frontend_text(&"诊断".repeat(10000), 256);
        assert!(unicode.len() <= 256);
        assert!(unicode.contains("Truncated"));
    }

    #[test]
    fn diagnostic_redaction_preserves_nonsecret_context() {
        let safe = frontend_text("images-import failed at item=7", 256);
        assert_eq!(safe, "images-import failed at item=7");
        let malformed = frontend_text("https://example.test/?%中文=value&item=1", 256);
        assert!(malformed.contains("item=1"));
    }
}
