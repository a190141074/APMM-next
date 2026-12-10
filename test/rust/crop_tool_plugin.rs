//! 裁切点位保持精确变体、来源摘要和复核状态；修改于 2026-12-10。
use super::*;

fn database() -> Value {
    json!({"schemaVersion":1,"profiles":[{
        "sourceCanonical":"UT_Hero_Card_101_02.png","targetCanonical":"UT_Hero_Card2_101_02.png",
        "target":"card2","sourceWidth":1168,"sourceHeight":1956,"sourceSha256":"a".repeat(64),
        "sourceRevision":"source-a","rect":{"x":10,"y":20,"width":420,"height":684},"status":"needs-review"
    }]})
}

#[test]
fn exact_source_variant_keeps_review_status_and_validates_hash_format() {
    let mut value = database();
    assert!(validate_profile_database(&value).is_ok());
    assert_eq!(value["profiles"][0]["status"], "needs-review");
    value["profiles"][0]["sourceSha256"] = json!("invalid");
    assert!(validate_profile_database(&value).is_err());
}

#[test]
fn cross_variant_and_out_of_bounds_profiles_are_rejected() {
    let mut value = database();
    value["profiles"][0]["targetCanonical"] = json!("UT_Hero_Card2_101_03.png");
    assert!(validate_profile_database(&value).is_err());
    let mut value = database();
    value["profiles"][0]["rect"]["x"] = json!(1100);
    assert!(validate_profile_database(&value).is_err());
}

#[test]
fn missing_references_remain_partial_without_invented_rectangles() {
    let mut value = database();
    value["profiles"][0]["status"] = json!("missing-reference");
    value["profiles"][0].as_object_mut().unwrap().remove("rect");
    assert!(validate_profile_database(&value).is_ok());
    assert!(value["profiles"][0].get("rect").is_none());
}
