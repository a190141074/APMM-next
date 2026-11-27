use super::*;
use serde_json::json;

fn fixture() -> AssetIndex {
    serde_json::from_value(json!({
        "schemaVersion":1,"catalogFingerprint":"catalog-a","sourceVersion":"3.3.0","scannedAt":12,"warnings":[],
        "resources":[
            {"id":"hero-a","name":"UT_Hero_Card_101","kind":"texture","category":"heroes","section":"card","entityId":"101","canonical":"UT_Hero_Card_101","status":"pending"},
            {"id":"hero-b","name":"UT_Hero_Card_999","kind":"texture","category":"heroes","section":"card","entityId":"999","canonical":"UT_Hero_Card_999","status":"pending"},
            {"id":"ui-a","name":"icon","kind":"fgui-sprite","category":"ui","section":"fgui","packageName":"BattleInfo","status":"pending"},
            {"id":"ui-b","name":"icon","kind":"fgui-sprite","category":"ui","section":"fgui","packageName":"Store","status":"unsupported"}
        ]
    })).unwrap()
}

#[test]
fn query_reuses_apmm_names_and_preserves_source_identity() {
    let index = fixture();
    let result = query_index(
        index,
        AssetQuery {
            search: Some("帕露南".into()),
            ..Default::default()
        },
        &crate::Library::default(),
        std::path::Path::new("B:/empty-assets"),
    )
    .unwrap();
    assert_eq!(result.total, 1);
    assert_eq!(
        result.items[0].resource_key.as_deref(),
        Some("card/UT_Hero_Card_101")
    );
    assert!(result
        .facets
        .categories
        .iter()
        .any(|item| item.key == "ui" && item.count == 2));
}

#[test]
fn ranges_are_unioned_and_recomputed_against_current_index() {
    let mut index = fixture();
    let scope = AssetScope {
        id: "characters".into(),
        name: "角色大立绘".into(),
        queries: None,
        query: AssetQuery {
            category: Some("heroes".into()),
            sections: vec!["card".into()],
            ..Default::default()
        },
    };
    let first = resolve_index(
        index.clone(),
        &[scope.clone()],
        &["hero-a".into(), "ui-a".into()],
        &crate::Library::default(),
    )
    .unwrap();
    assert_eq!(first.ids, vec!["hero-a", "hero-b", "ui-a"]);
    let mut added = index.resources[1].clone();
    added.id = "new-hero".into();
    added.name = "UT_Hero_Card_998".into();
    added.canonical = Some(added.name.clone());
    added.entity_id = Some("998".into());
    index.resources.push(added);
    assert!(
        resolve_index(index, &[scope], &[], &crate::Library::default())
            .unwrap()
            .ids
            .contains(&"new-hero".into())
    );
}

#[test]
fn unknown_selected_id_is_not_silently_replaced_by_all_resources() {
    assert!(resolve_index(
        fixture(),
        &[],
        &["missing-id".into()],
        &crate::Library::default()
    )
    .is_err());
    assert!(
        resolve_index(fixture(), &[], &[], &crate::Library::default())
            .unwrap()
            .ids
            .is_empty()
    );
}

#[test]
fn category_and_object_filters_intersect_and_limit_is_bounded() {
    let query = AssetQuery {
        category: Some("heroes".into()),
        entity_ids: vec!["999".into()],
        limit: Some(50000),
        ..Default::default()
    };
    let result = query_index(
        fixture(),
        query,
        &crate::Library::default(),
        std::path::Path::new("B:/empty-assets"),
    )
    .unwrap();
    assert_eq!(result.total, 1);
    assert_eq!(result.items[0].id, "hero-b");
    assert!(result.items[0]
        .entity_name
        .as_deref()
        .unwrap()
        .contains("999"));
}

#[test]
fn index_validation_rejects_duplicate_ids_and_unknown_schema() {
    let mut index = fixture();
    index.resources.push(index.resources[0].clone());
    assert!(validate_index(&index).is_err());
    index.resources.pop();
    index.schema_version = 2;
    assert!(validate_index(&index).is_err());
}

#[test]
fn image_resolution_rejects_paths_outside_outimg_and_modified_files() {
    let root = crate::staging::create("asset-workbench-test").unwrap();
    let mut row = fixture().resources.remove(0);
    row.image_path = Some("../outside.png".into());
    assert!(checked_image(&root, &row).is_err());
    row.image_path = Some("outimg/missing.png".into());
    assert!(checked_image(&root, &row).is_err());
    std::fs::create_dir_all(root.join("outimg")).unwrap();
    std::fs::write(root.join("outimg/test.png"), b"wrong bytes").unwrap();
    row.image_path = Some("outimg/test.png".into());
    row.sha256 = Some("a".repeat(64));
    assert!(checked_image(&root, &row).is_err());
    crate::staging::remove(root).unwrap();
}

#[test]
fn exported_paths_keep_full_names_and_distinguish_same_name_sources() {
    let rows = fixture().resources;
    let a = export::relative_path(&rows[2], false);
    let b = export::relative_path(&rows[3], false);
    assert_ne!(a, b);
    assert!(a.to_string_lossy().contains("BattleInfo"));
    let hero = export::relative_path(&rows[0], false);
    assert!(hero.to_string_lossy().ends_with("UT_Hero_Card_101.png"));
}

#[test]
fn scope_validation_rejects_duplicate_and_unbounded_values() {
    let scope = AssetScope {
        id: "mine".into(),
        name: "我的方案".into(),
        queries: None,
        query: Default::default(),
    };
    assert!(validate_scopes(&[scope.clone()]).is_ok());
    assert!(validate_scopes(&[scope.clone(), scope]).is_err());
}

#[test]
fn named_scope_preserves_union_and_explicit_image_queries() {
    let scope = AssetScope {
        id: "mixed".into(),
        name: "角色与一张界面图".into(),
        query: Default::default(),
        queries: Some(vec![
            AssetQuery {
                entity_ids: vec!["101".into()],
                ..Default::default()
            },
            AssetQuery {
                ids: vec!["ui-b".into()],
                ..Default::default()
            },
        ]),
    };
    let result = resolve_index(fixture(), &[scope], &[], &crate::Library::default()).unwrap();
    assert_eq!(result.ids, vec!["hero-a", "ui-b"]);
}

#[test]
fn confirmed_display_category_wins_over_plugin_classification() {
    let mut index = fixture();
    let row = &mut index.resources[0];
    row.name = "UT_Hero_Card2_1061".into();
    row.canonical = Some(row.name.clone());
    row.section = "card2".into();
    row.entity_id = Some("1061".into());
    let result = query_index(
        index,
        Default::default(),
        &crate::Library::default(),
        std::path::Path::new("B:/empty-assets"),
    )
    .unwrap();
    let row = result.items.iter().find(|r| r.id == "hero-a").unwrap();
    assert_eq!(row.category, "monsters");
    assert_eq!(row.section, "card2");
    assert_eq!(
        row.resource_key.as_deref(),
        Some("card2/UT_Hero_Card2_1061")
    );
}

#[test]
fn validated_png_resolves_and_corrupt_same_named_file_is_hidden() {
    let root = crate::staging::create("asset-workbench-image").unwrap();
    std::fs::create_dir(root.join("outimg")).unwrap();
    let file = root.join("outimg/image.png");
    image::RgbaImage::from_pixel(2, 2, image::Rgba([21, 32, 43, 128]))
        .save(&file)
        .unwrap();
    let mut row = fixture().resources.remove(0);
    row.status = "ready".into();
    row.image_path = Some("outimg/image.png".into());
    row.sha256 = Some(crate::sha256_file(&file).unwrap());
    assert_eq!(
        checked_image(&root, &row).unwrap(),
        file.canonicalize().unwrap()
    );
    std::fs::write(&file, b"corrupted file").unwrap();
    assert!(checked_image(&root, &row).is_err());
    crate::staging::remove(root).unwrap();
}

#[test]
fn pending_index_is_empty_without_creating_files() {
    let root = crate::staging::create("asset-workbench-empty").unwrap();
    let result = load_index(&root).unwrap();
    assert_eq!(result.schema_version, 1);
    assert!(result.resources.is_empty());
    assert!(!root.join("workbench").exists());
    crate::staging::remove(root).unwrap();
}

#[test]
fn capability_detection_requires_real_workbench_commands() {
    assert!(!probe::supports_workbench(
        &json!({"version":"999.0.0","commands":["check","sync"]})
    ));
    assert!(!probe::supports_workbench(
        &json!({"workbench":1,"commands":["scan"]})
    ));
    assert!(probe::supports_workbench(
        &json!({"workbench":1,"commands":["scan","extract-selection","check"]})
    ));
}

#[test]
fn scope_file_write_limit_matches_read_limit_and_preserves_previous_schemes() {
    let root = crate::staging::create("asset-scope-byte-limit").unwrap();
    let path = root.join("scopes.json");
    let mut scopes = vec![AssetScope {
        id: "large-selection".into(),
        name: "原方案".into(),
        query: AssetQuery {
            ids: (0..1024)
                .map(|number| format!("{number:04}{}", "x".repeat(2044)))
                .collect(),
            ..Default::default()
        },
        queries: None,
    }];
    let mut excess = serde_json::to_vec_pretty(&scopes).unwrap().len() - MAX_SCOPE_BYTES;
    for id in &mut scopes[0].query.ids {
        let remove = excess.min(id.len() - 32);
        id.truncate(id.len() - remove);
        excess -= remove;
    }
    assert_eq!(excess, 0);
    assert_eq!(
        serde_json::to_vec_pretty(&scopes).unwrap().len(),
        MAX_SCOPE_BYTES
    );
    save_scopes(&path, &scopes).unwrap();
    let original = fs::read(&path).unwrap();
    assert_eq!(original.len(), MAX_SCOPE_BYTES);
    scopes[0].query.ids[0].push('x');
    assert_eq!(
        serde_json::to_vec_pretty(&scopes).unwrap().len(),
        MAX_SCOPE_BYTES + 1
    );
    assert!(save_scopes(&path, &scopes)
        .unwrap_err()
        .contains("动态范围"));
    assert_eq!(fs::read(&path).unwrap(), original);
    assert!(!path.with_extension("json.pending").exists());
    crate::staging::remove(root).unwrap();
}
