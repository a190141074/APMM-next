//! 验证内嵌官方身份优先于提取对应表，外部对应表仍可补齐未知槽位。
use super::*;
use serde_json::json;

#[test]
fn catalog_names_keep_full_official_slot_with_png_case_variants() {
    for name in [
        "UT_Item_AccountBackground_71112_Max-sfw",
        "UT_Item_AccountBackground_71112_Max-sfw.png",
        "UT_Item_AccountBackground_71112_Max-sfw.PNG",
    ] {
        let parsed = parse_filename(name).unwrap();
        assert_eq!(parsed.canonical, "UT_Item_AccountBackground_71112_Max-sfw");
        assert_eq!(parsed.section_key, "fashion_background_icon");
        assert_eq!(parsed.hero_id, "71212");
    }
}

#[test]
fn catalog_names_keep_official_owner_when_extracted_suffix_differs() {
    let names = index_names(
        &[],
        &[
            json!({"canonical":"UT_Item_AccountBackground_71112_Max-sfw","section":"fashion_background_icon","entityId":"71212"}),
        ],
        &[
            json!({"canonical":"UT_Item_AccountBackground_71112_Max-sfw","section":"fashion_background_icon","heroId":"71112_Max"}),
        ],
    );
    assert_eq!(
        names["UT_Item_AccountBackground_71112_Max-sfw"],
        ("fashion_background_icon".into(), "71212".into())
    );
}

#[test]
fn catalog_names_preserve_legacy_identity_and_supplement_unknown_maps() {
    let names = index_names(
        &[json!({"canonical":"UT_Hero_Card_101","section":"card","heroId":"101"})],
        &[],
        &[
            json!({"canonical":"UT_Hero_Card_101","section":"other_item_icons","heroId":"bad"}),
            json!({"canonical":"UT_Platform_Future","section":"map_platform","heroId":"Future"}),
            json!({"canonical":"broken","section":"map_platform"}),
        ],
    );
    assert_eq!(names["UT_Hero_Card_101"], ("card".into(), "101".into()));
    assert_eq!(
        names["UT_Platform_Future"],
        ("map_platform".into(), "Future".into())
    );
    assert!(!names.contains_key("broken"));
}

#[test]
fn catalog_names_prefer_complete_catalog_over_legacy_manifest_metadata() {
    let names = index_names(
        &[
            json!({"canonical":"UT_AccountBackground_71112_Max","section":"account_background","heroId":"71112"}),
        ],
        &[
            json!({"canonical":"UT_AccountBackground_71112_Max","section":"fashion_background","entityId":"71212"}),
        ],
        &[],
    );
    assert_eq!(
        names["UT_AccountBackground_71112_Max"],
        ("fashion_background".into(), "71212".into())
    );
}
