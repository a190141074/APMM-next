use super::*;

#[test]
fn preserve_cosmetic_theme_activity_and_store_slots() {
    for (name, section, entity) in [
        ("UT_GachaTheme_10_CN", "gacha_theme", "10_CN"),
        ("UT_GachaTheme_20_20261112_sfw", "gacha_theme", "20_20261112"),
        ("UT_Banner_405231_TC", "banner", "405231_TC"),
        ("UT_ProductRecommendation_607300_sfw", "product_recommendation", "607300"),
        ("UT_Activity_202406070_MainHero_01", "activity", "202406070_MainHero_01"),
        ("UT_Store_ExchangeCharacter", "store", "ExchangeCharacter"),
    ] {
        let parsed = parse_filename(&format!("{name}.png")).unwrap();
        assert_eq!(parsed.section_key, section, "{name}");
        assert_eq!(parsed.hero_id, entity, "{name}");
        assert_eq!(parsed.canonical, name, "{name}");
        assert_eq!(view_category(section), "cosmetics", "{name}");
    }
}

#[test]
fn catalog_cosmetic_prefixes_keep_every_recorded_texture_slot() {
    let evidence: serde_json::Value = serde_json::from_str(include_str!(
        "../../../config/catalog-evidence/resource-evidence.json"
    ))
    .unwrap();
    for (prefix, section) in [
        ("UT_GachaTheme_", "gacha_theme"),
        ("UT_Banner_", "banner"),
        ("UT_ProductRecommendation_", "product_recommendation"),
        ("UT_Activity_", "activity"),
        ("UT_Store_", "store"),
    ] {
        let names: Vec<_> = evidence["assets"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|row| row["name"].as_str())
            .filter(|name| name.starts_with(prefix))
            .collect();
        assert!(!names.is_empty(), "{prefix}");
        for name in names {
            let parsed = parse_filename(&format!("{name}.PNG")).unwrap();
            assert_eq!(parsed.section_key, section, "{name}");
            assert_eq!(parsed.canonical, name, "{name}");
        }
    }
}

#[test]
fn preserve_special_assets() {
    for name in [
        "UT_Relic_50075_1",
        "UT_Relic_Attack",
        "cursor_up",
        "cursor_down",
        "UT_HandCard_20006_sfw",
    ] {
        assert_eq!(parse_filename(name).unwrap().canonical, name)
    }
    assert_eq!(
        parse_filename("UT_Hero_ProfilePhoto_1001")
            .unwrap()
            .section_key,
        "monster_profile"
    );
}
