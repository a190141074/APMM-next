use super::*;
#[test]
fn rejects_css_and_missing_selection_without_affecting_defaults() {
    let defaults: serde_json::Value =
        serde_json::from_str(include_str!("../../../config/themes.json")).unwrap();
    let mut settings = AppearanceSettings::default();
    settings.validate().unwrap();
    let scheme = ThemeScheme {
        id: uuid::Uuid::new_v4().to_string(),
        name: "配色".into(),
        light: serde_json::from_value(defaults["light"].clone()).unwrap(),
        dark: serde_json::from_value(defaults["dark"].clone()).unwrap(),
    };
    settings.active_scheme_id = scheme.id.clone();
    settings.schemes.push(scheme);
    settings.validate().unwrap();
    settings.schemes[0].light.accent = "url(https://invalid)".into();
    assert!(settings.validate().is_err());
    settings.schemes.clear();
    assert!(settings.validate().is_err());
}
