use super::*;

#[test]
fn diagnostic_redaction_handles_secret_key_prefixes_and_suffixes() {
    let safe = frontend_text(
        r#"{"credentials":"credential-value","passwordHash":"password-value","tokenValue":"token-value","clientSecretId":"client-value","context":"import"}"#,
        16384,
    );
    for value in [
        "credential-value",
        "password-value",
        "token-value",
        "client-value",
    ] {
        assert!(!safe.contains(value), "秘密键前后缀不能泄露值：{value}");
    }
    assert!(safe.contains("import"));
}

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
