//! 验证独立目录的身份、资料边界和缺图行为，不访问用户资源库。
//! Modified by OpenAI - 2026-12-10。
use super::*;
use serde_json::json;

fn fixture() -> CatalogData {
    CatalogData {
        sections: vec![SectionDef {
            key: "card".into(),
            label: "大立绘".into(),
            group: "cards".into(),
            category: "heroes".into(),
            asset_dir: "cards/card".into(),
            regex: r"^UT_Hero_Card_(\d+)".into(),
            strip_index: false,
            strip_skin: false,
        }],
        resources: vec![ResourceRecord {
            key: "card/UT_Hero_Card_307".into(),
            category: "heroes".into(),
            entity_id: "307".into(),
            entity_name: "新角色".into(),
            name_known: true,
            section: "card".into(),
            section_label: "大立绘".into(),
            canonical: "UT_Hero_Card_307".into(),
            full_name: "UT_Hero_Card_307".into(),
            application_slot: "UT_Hero_Card_307".into(),
            original_status: "not-extracted".into(),
            ..Default::default()
        }],
        manifest: vec![],
        heroes: HashMap::new(),
        monsters: HashMap::new(),
        card_names: HashMap::new(),
        matching_rules: json!({"aliases":{},"overrides":{},"rejected":[]}),
        sources: vec![],
        relations: vec![],
        sprite_regions: vec![],
        layouts: vec![],
    }
}

#[test]
fn accepts_new_known_slot_without_images_and_projects_its_revision() {
    let snapshot = build("fixture-b", 2, fixture()).unwrap();
    let row = snapshot.resource("card/UT_Hero_Card_307").unwrap();
    assert!(row.original_url.is_none());
    assert_eq!(row.registered_category.as_deref(), Some("heroes"));
    assert_eq!(snapshot.identity("UT_Hero_Card_307"), Some(("card", "307")));
    assert_eq!(snapshot.view().revision, "fixture-b");
    assert_eq!(snapshot.view().sequence, 2);
}

#[test]
fn display_category_never_redirects_registered_storage_for_known_slots() {
    let snapshot = seed();
    let _pin = crate::resource_index::state::pin(std::sync::Arc::new(snapshot.clone()));
    for key in [
        "card2/UT_Hero_Card2_1061",
        "thin_card/UT_Hero_ThinCard_1061",
    ] {
        let row = snapshot.resource(key).unwrap();
        assert_eq!(row.category, "monsters");
        assert_eq!(row.registered_category.as_deref(), Some("heroes"));
        let slot = crate::management_types::ResourceSlot {
            category: row.registered_category.clone().unwrap(),
            hero_id: row.entity_id.clone(),
            section_key: row.section.clone(),
            canonical: row.canonical.clone(),
        };
        assert!(slot.valid());
    }
}

#[test]
fn newly_declared_part_uses_the_same_parser_and_workspace_without_a_program_change() {
    let mut data = fixture();
    let part = &mut data.sections[0];
    part.key = "new_part".into();
    part.regex = r"^UT_Hero_NewPart_(\d+)".into();
    let row = &mut data.resources[0];
    row.section = "new_part".into();
    row.canonical = "UT_Hero_NewPart_307".into();
    row.key = format!("new_part/{}", row.canonical);
    row.full_name = row.canonical.clone();
    row.application_slot = row.canonical.clone();
    let snapshot = std::sync::Arc::new(build("new-part-a", 1, data).unwrap());
    let _pin = crate::resource_index::state::pin(snapshot);
    let parsed = crate::parse_filename("UT_Hero_NewPart_307.png").unwrap();
    assert_eq!(parsed.section_key, "new_part");
    assert!(crate::management_types::ResourceSlot::from_parsed(&parsed).valid());
    let workspace = crate::workspace::snapshot_from_library(&crate::Library::default());
    assert!(workspace
        .resources
        .iter()
        .any(|row| row.key == "new_part/UT_Hero_NewPart_307"));
}

#[test]
fn rejects_duplicate_full_keys_and_ambiguous_canonicals() {
    let mut data = fixture();
    data.resources.push(data.resources[0].clone());
    assert!(build("dup", 1, data).unwrap_err().contains("重复"));
    let mut data = fixture();
    let mut section = data.sections[0].clone();
    section.key = "other".into();
    data.sections.push(section);
    let mut row = data.resources[0].clone();
    row.key = format!("other/{}", row.canonical);
    row.section = "other".into();
    data.resources.push(row);
    assert!(build("ambiguous", 1, data).unwrap_err().contains("歧义"));
}

#[test]
fn rejects_unknown_sections_and_nonportable_patterns() {
    let mut data = fixture();
    data.resources[0].section = "missing".into();
    data.resources[0].key = "missing/UT_Hero_Card_307".into();
    assert!(build("section", 1, data).unwrap_err().contains("部位"));
    for pattern in [
        "(?i)^UT_Hero_Card_(\\d+)",
        "^UT_Hero_Card_(?<id>\\d+)",
        "^UT_Hero_Card_(?:\\d+)$",
    ] {
        let mut data = fixture();
        data.sections[0].regex = pattern.into();
        assert!(build("regex", 1, data).is_err(), "{pattern}");
    }
}

#[test]
fn rejects_user_state_and_paths_in_public_metadata() {
    for field in ["active", "path", "files", "disabled"] {
        let mut data = fixture();
        match field {
            "active" => data.resources[0].active_hash = Some("a".repeat(64)),
            "path" => data.resources[0].original_url = Some("D:/private/image.png".into()),
            "files" => data.resources[0].files.push(crate::dto::ModFile {
                hash: "a".repeat(64),
                source_name: "用户候选".into(),
                path: "vault/user.png".into(),
                info: None,
                classification: None,
            }),
            _ => data.resources[0].disabled = true,
        }
        assert!(build("private", 1, data).unwrap_err().contains("用户状态"));
    }
}

#[test]
fn rejects_unknown_professional_references_and_invalid_regions() {
    let mut data = fixture();
    data.relations = vec![json!({"from":"card/UT_Hero_Card_307","to":"missing","kind":"uses"})];
    assert!(build("relation", 1, data).unwrap_err().contains("引用"));
    let mut data = fixture();
    data.sources =
        vec![json!({"id":"atlas","snapshot":"source-a","kind":"texture","width":32,"height":32})];
    data.sprite_regions = vec![
        json!({"id":"region","atlasKey":"atlas","sourceRevision":"source-a", "rect":[0,0,64,2],"rotated":false,"offset":[0,0],"originalSize":[64,2]}),
    ];
    assert!(build("region", 1, data).unwrap_err().contains("区域"));
}

#[test]
fn accepts_bounded_professional_graph_without_executing_metadata() {
    let mut data = fixture();
    data.sources =
        vec![json!({"id":"atlas","snapshot":"source-a","kind":"texture","width":32,"height":32})];
    data.relations = vec![json!({"from":"card/UT_Hero_Card_307","to":"atlas","kind":"uses"})];
    data.sprite_regions = vec![
        json!({"id":"region","resourceKey":"card/UT_Hero_Card_307", "atlasKey":"atlas","sourceRevision":"source-a","rect":[0,0,8,8],"rotated":false,"offset":[0,0],"originalSize":[8,8]}),
    ];
    data.layouts = vec![
        json!({"id":"scene-a","revision":"source-a","nodes":[{"id":"node-a","resourceKey":"card/UT_Hero_Card_307"}]}),
    ];
    assert!(build("graph", 1, data.clone()).is_ok());
    data.layouts[0]["script"] = json!("execute()");
    assert!(build("script", 1, data).is_err());
}

#[test]
fn seed_preserves_official_owner_and_every_missing_image_row() {
    let snapshot = seed();
    assert_eq!(snapshot.data.resources.len(), 4094);
    for (canonical, section, id) in [
        ("UT_Hero_Card_307", "card", "307"),
        ("UT_Hero_Card_308", "card", "308"),
        ("UT_Hero_Bust_128_02_0_sfw", "busts", "128"),
        ("UT_Relic_50103", "relic", "50103"),
        ("UT_Monster_Card_1078", "monster_card", "1078"),
    ] {
        assert_eq!(snapshot.identity(canonical), Some((section, id)));
    }
    assert_eq!(snapshot.resource("profile_photos/UT_Hero_ProfilePhoto_307").unwrap().category, "heroes");
    assert_eq!(snapshot.resource("monster_profile/UT_Hero_ProfilePhoto_1078").unwrap().category, "monsters");
    assert_eq!(
        snapshot.identity("UT_Item_AccountBackground_71112_Max-sfw"),
        Some(("fashion_background_icon", "71212"))
    );
    assert!(snapshot
        .data
        .resources
        .iter()
        .all(|row| row.original_url.is_none() && row.files.is_empty()));
}

#[test]
fn consumers_share_pinned_new_identity_and_keep_user_display_names() {
    let mut data = fixture();
    data.heroes.insert(
        "307".into(),
        HeroMeta {
            cn: "官方新角色".into(),
            ..Default::default()
        },
    );
    let snapshot = std::sync::Arc::new(build("consumer-b", 2, data).unwrap());
    let _pin = crate::resource_index::state::pin(snapshot);
    let parsed = crate::parse_filename("UT_Hero_Card_307.PNG").unwrap();
    assert_eq!(
        (parsed.section_key.as_str(), parsed.hero_id.as_str()),
        ("card", "307")
    );
    assert_eq!(crate::catalog::builtin_hero_ids(), vec!["307"]);
    assert_eq!(
        crate::catalog::manifest_canonicals("307", "card"),
        vec!["UT_Hero_Card_307"]
    );
    let mut lib = crate::Library::default();
    lib.settings
        .display_names
        .insert("307".into(), "用户名字".into());
    let row = crate::workspace_catalog::record(&lib, "card", "UT_Hero_Card_307", "307");
    assert_eq!(row.entity_name, "用户名字");
    assert_eq!(crate::catalog::display_name_of(&lib, "307"), "用户名字");
}

#[test]
fn raw_unknown_user_fields_are_rejected_before_deserialization() {
    let mut value = serde_json::to_value(fixture()).unwrap();
    value["resources"][0]["path"] = json!("D:/private.png");
    assert!(validate_public_value(&value).is_err());
}
