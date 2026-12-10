//! 定向提取无需全量索引，范围协议不可静默扩张；修改日期：2026-11-27。
use super::*;

#[test]
fn empty_index_offers_registered_parts_and_entities_without_scan() {
    let result = query_index(
        AssetIndex::default(),
        AssetQuery::default(),
        &Library::default(),
        Path::new("B:/no-assets"),
    )
    .unwrap();
    assert_eq!(result.coverage.as_deref(), Some("none"));
    assert_eq!(result.total, 0);
    assert!(result
        .facets
        .sections
        .iter()
        .any(|part| part.category == "heroes" && part.key == "card"));
    assert!(result
        .facets
        .entities
        .iter()
        .any(|entity| entity.category == "heroes" && entity.id == "101"));
    for section in ["card2", "thin_card"] {
        assert!(result
            .facets
            .sections
            .iter()
            .any(|part| part.category == "monsters" && part.key == section));
        assert!(result
            .facets
            .sections
            .iter()
            .any(|part| part.category == "heroes" && part.key == section));
    }
    assert!(result
        .facets
        .entities
        .iter()
        .any(|entity| entity.category == "monsters" && entity.id == "1061"));
    assert!(!result
        .facets
        .entities
        .iter()
        .any(|entity| entity.category == "heroes" && entity.id == "1061"));
}

#[test]
fn scope_request_needs_no_index_and_retains_intersection() {
    let request = scope::request(
        &json!({"queries":[{"category":"heroes","sections":["card"],"entityIds":["101"]}]}),
        &Library::default(),
    )
    .unwrap();
    assert_eq!(request["schemaVersion"], 1);
    assert_eq!(request["queries"][0]["category"], "heroes");
    assert_eq!(request["queries"][0]["sections"], json!(["card"]));
    assert_eq!(request["queries"][0]["entityIds"], json!(["101"]));
    assert!(request.get("catalogFingerprint").is_none());
}

#[test]
fn scoped_request_rejects_unknown_query_constraints_instead_of_dropping_them() {
    for (field, constraint) in [
        ("entityId", json!("101")),
        ("section", json!("card")),
        ("stats", json!("pending")),
        ("excludedIds", json!(["hero-a"])),
    ] {
        let mut query = json!({"category":"heroes"});
        query[field] = constraint;
        let result = scope::request(&json!({"queries":[query]}), &Library::default());
        assert!(
            result.is_err(),
            "未知范围约束 {field} 被静默忽略：{result:?}"
        );
    }
}

#[test]
fn scoped_request_rejects_unknown_top_level_constraints_instead_of_dropping_them() {
    for (field, constraint) in [
        ("entityIds", json!(["101"])),
        ("excludedId", json!(["hero-a"])),
        ("status", json!("pending")),
        ("ids", json!(["hero-a"])),
    ] {
        let mut args = json!({"command":"extract-scope","queries":[{"category":"heroes"}]});
        args[field] = constraint;
        let result = scope::request(&args, &Library::default());
        assert!(
            result.is_err(),
            "未知顶层约束 {field} 被静默忽略：{result:?}"
        );
    }
}

#[test]
fn scoped_request_keeps_known_constraints_and_ignores_only_pagination() {
    let request = scope::request(
        &json!({"command":"extract-scope","queries":[{"category":"heroes","entityIds":["101"],"status":"all","offset":72,"limit":72}],"excludedIds":["hero-a"]}),
        &Library::default(),
    ).unwrap();
    assert_eq!(
        request["queries"][0],
        json!({"category":"heroes","entityIds":["101"]})
    );
    assert_eq!(request["excludedIds"], json!(["hero-a"]));
    for status in ["pending", "unrecognized-state"] {
        assert!(scope::request(
            &json!({"queries":[{"category":"heroes","status":status}]}),
            &Library::default()
        )
        .is_err());
    }
}

#[test]
fn scoped_request_strictness_keeps_legacy_asset_query_deserialization_compatible() {
    let query: AssetQuery =
        serde_json::from_value(json!({"category":"heroes","legacyClientHint":"unchanged"}))
            .unwrap();
    assert_eq!(query.category.as_deref(), Some("heroes"));
}

#[test]
fn named_scope_uses_trusted_entity_identity_and_keeps_other_terms() {
    let request = scope::request(
        &json!({"queries":[{"category":"heroes","search":"帕露南 Card"}]}),
        &Library::default(),
    )
    .unwrap();
    assert_eq!(request["queries"][0]["entityIds"], json!(["101"]));
    assert_eq!(request["queries"][0]["search"], "Card");
    assert!(scope::request(
        &json!({"queries":[{"category":"heroes","search":"不存在的名字"}]}),
        &Library::default()
    )
    .is_err());
}

#[test]
fn scope_rejects_unbounded_or_state_based_queries_instead_of_expanding_them() {
    for args in [
        json!({"queries":[{}]}),
        json!({"queries":[]}),
        json!({"queries":[{"category":"heroes","status":"ready"}]}),
        json!({"queries":[{"category":"ui"}]}),
    ] {
        assert!(
            scope::request(&args, &Library::default()).is_err(),
            "{args}"
        );
    }
}

#[test]
fn scoped_capability_requires_both_new_commands_and_explicit_flag() {
    assert!(!probe::supports_scoped(
        &json!({"workbench":1,"commands":["scan","extract-selection"]})
    ));
    assert!(!probe::supports_scoped(
        &json!({"scopedSelection":1,"commands":["prepare-selection"]})
    ));
    assert!(probe::supports_scoped(
        &json!({"scopedSelection":1,"commands":["prepare-selection","extract-scope"]})
    ));
}

#[test]
fn scoped_explicit_image_ids_keep_indexed_ui_constraints_without_opening_discovery() {
    let request = scope::request(&json!({"queries":[{"category":"heroes","entityIds":["101"]},{"category":"ui","sections":["ui_sprites"],"ids":["known-fgui"]}]}), &Library::default()).unwrap();
    assert_eq!(request["queries"].as_array().unwrap().len(), 2);
    assert_eq!(request["queries"][1]["category"], "ui");
    assert_eq!(request["queries"][1]["sections"], json!(["ui_sprites"]));
    assert_eq!(request["queries"][1]["ids"], json!(["known-fgui"]));
    for query in [
        json!({"category":"ui","sections":["ui_sprites"]}),
        json!({"category":"arbitrary","ids":["known-fgui"]}),
        json!({"sections":["arbitrary"],"ids":["known-fgui"]}),
    ] {
        assert!(scope::request(&json!({"queries":[query]}), &Library::default()).is_err());
    }
}
