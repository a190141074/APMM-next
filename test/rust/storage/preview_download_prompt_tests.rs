use super::Settings;

#[test]
fn old_settings_default_to_prompt_and_allow_disabling_it() {
    let old: Settings = serde_json::from_str("{}").expect("旧设置可读取");
    assert!(old.preview_download_prompt);

    let disabled: Settings =
        serde_json::from_str(r#"{"previewDownloadPrompt":false}"#).expect("新设置可读取");
    assert!(!disabled.preview_download_prompt);
}
