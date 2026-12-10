//! 同一个测试程序消费真实 A/B 资料和用户提供的 PNG，不写实际游戏或玩家资料。
use super::*;
use crate::management_types::{GlobalPreset, PresetItem, ResourceSlot};
use serde_json::json;
use std::io::{Cursor, Write};

#[test]
#[ignore = "需要显式提供已核验的真实资料包与原图目录"]
fn real_cache_updates_imports_packages_presets_and_layouts_without_changing_the_program() {
    let pair = std::path::PathBuf::from(
        std::env::var("APMM_INDEX_REAL_PAIR").expect("提供真实资料包目录"),
    );
    let cache =
        std::path::PathBuf::from(std::env::var("APMM_INDEX_REAL_CACHE").expect("提供只读原图目录"));
    let public: [u8; 32] = hex(
        &fs::read_to_string(pair.join("temporary-public.hex"))
            .unwrap()
            .trim(),
        32,
    )
    .unwrap()
    .try_into()
    .unwrap();
    let root = std::path::PathBuf::from(std::env::var("APMM_WORK_DIR").unwrap())
        .join("real-index-acceptance")
        .join(uuid::Uuid::new_v4().simple().to_string());
    fs::create_dir_all(&root).unwrap();
    let executable = std::env::current_exe().unwrap();
    let program_hash = crate::sha256_file(&executable).unwrap();
    let seed = catalog::seed();
    assert!(seed.resource("card2/UT_Hero_Card2_307").is_none());
    assert!(seed.resource("card2/UT_Hero_Card2_308").is_none());
    fs::write(
        root.join("library-sentinel.json"),
        b"presets-favorites-user-state",
    )
    .unwrap();
    let cancel = AtomicBool::new(false);
    let (_, first, _) = activate_at(
        &root,
        prepare_archive(&pair.join("catalog-a.zip"), &public).unwrap(),
        &seed,
        &public,
        &cancel,
    )
    .unwrap();
    assert!(first.resource("card2/UT_Hero_Card2_307").is_some());
    assert!(first.resource("card2/UT_Hero_Card2_308").is_none());
    let (_, second, _) = activate_at(
        &root,
        prepare_archive(&pair.join("catalog-b.zip"), &public).unwrap(),
        &first,
        &public,
        &cancel,
    )
    .unwrap();
    assert!(second.resource("card2/UT_Hero_Card2_307").is_some());
    assert!(second.resource("card2/UT_Hero_Card2_308").is_some());
    let _pin = super::super::state::pin(second.clone());
    let canonical = "UT_Hero_Card2_308";
    let source = cache.join("Texture2D").join(format!("{canonical}.png"));
    crate::image_import::validate_png(&source).unwrap();
    let source_bytes = fs::read(&source).unwrap();
    let source_hash = crate::sha256_bytes(&source_bytes);
    assert_eq!(second.preview_file("308", "card2", canonical), None);
    let parsed = crate::parse_filename(canonical).unwrap();
    let slot = ResourceSlot::from_parsed(&parsed);
    assert!(slot.valid());
    assert_eq!(
        (&slot.hero_id, &slot.section_key),
        (&"308".to_string(), &"card2".to_string())
    );
    let vault = root.join("vault");
    fs::create_dir_all(&vault).unwrap();
    let library_path = root.join("user-library.json");
    let result = crate::image_import::import_into(
        json!({"paths":[source],"dropMode":false}),
        crate::Library::default(),
        &vault,
        |lib| fs::write(&library_path, serde_json::to_vec(lib).unwrap()).map_err(|e| e.to_string()),
    )
    .unwrap();
    assert_eq!(result.len(), 1);
    assert!(result[0].ok);
    assert_eq!(result[0].hash.as_deref(), Some(source_hash.as_str()));
    let lib: crate::Library = serde_json::from_slice(&fs::read(&library_path).unwrap()).unwrap();
    let preset = GlobalPreset {
        id: "real-308".into(),
        name: "新角色资料测试".into(),
        scope: "local".into(),
        items: vec![PresetItem {
            category: slot.category.clone(),
            hero_id: slot.hero_id.clone(),
            section_key: slot.section_key.clone(),
            canonical: canonical.into(),
            hash: source_hash.clone(),
            display_name: canonical.into(),
        }],
        ..Default::default()
    };
    let game = root.join("isolated-modimg");
    fs::create_dir_all(&game).unwrap();
    let mut connected = lib;
    connected.settings.modimg_path = game.to_string_lossy().into_owned();
    let preview =
        crate::preset_domain::preview_with(&connected, &preset, &vault, &game, vec![slot.clone()]);
    assert!(preview.can_apply, "{:?}", preview.issues);
    assert!(preview.changes[0].issues.is_empty());
    let meta = crate::packages::PackageFileMeta {
        category: slot.category.clone(),
        entity_id: slot.hero_id.clone(),
        section_key: slot.section_key.clone(),
        canonical: canonical.into(),
        hash: source_hash.clone(),
        ext: ".png".into(),
        source_name: format!("{canonical}.png"),
        ..Default::default()
    };
    let manifest = json!({"formatVersion":2,"appVersion":env!("CARGO_PKG_VERSION"),"createdAt":0,"files":[meta]});
    let mut writer = zip::ZipWriter::new(Cursor::new(Vec::new()));
    let options =
        zip::write::SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
    writer.start_file("manifest.json", options).unwrap();
    writer
        .write_all(&serde_json::to_vec(&manifest).unwrap())
        .unwrap();
    writer
        .start_file(format!("payload/{source_hash}"), options)
        .unwrap();
    writer.write_all(&source_bytes).unwrap();
    let encrypted = crate::packages::encrypt_package_with_params(
        &writer.finish().unwrap().into_inner(),
        "local-fixture",
        19456,
        2,
        1,
    )
    .unwrap();
    let package = root.join("new-character.apmod");
    fs::write(&package, encrypted).unwrap();
    let files =
        crate::packages::author_package_files(&package.to_string_lossy(), "local-fixture").unwrap();
    assert_eq!(files[0].1, source_bytes);
    assert_eq!(
        crate::packages::normalized_package_meta(&files[0].0).canonical,
        canonical
    );
    let work_file = crate::workshop::WorkFile {
        name: format!("{canonical}.png"),
        canonical: canonical.into(),
        sha256: source_hash.clone(),
        bytes: source_bytes.len() as u64,
        ..Default::default()
    };
    assert_eq!(work_file.parsed().unwrap().hero_id, "308");
    drop(_pin);
    let (_, graph, _) = activate_at(
        &root,
        prepare_archive(&pair.join("catalog-professional.zip"), &public).unwrap(),
        &second,
        &public,
        &cancel,
    )
    .unwrap();
    assert_eq!(graph.data.layouts.len(), 1);
    assert_eq!(graph.data.sprite_regions.len(), 2);
    assert_eq!(graph.data.layouts[0]["nodes"].as_array().unwrap().len(), 2);
    assert_eq!(
        fs::read(root.join("library-sentinel.json")).unwrap(),
        b"presets-favorites-user-state"
    );
    assert_eq!(crate::sha256_file(&executable).unwrap(), program_hash);
    assert_eq!(
        crate::sha256_file(&cache.join("Texture2D").join(format!("{canonical}.png"))).unwrap(),
        source_hash
    );
    fs::write(root.join("acceptance.json"), serde_json::to_vec_pretty(&json!({"programSha256":program_hash,"firstRevision":first.revision,"secondRevision":second.revision,"graphRevision":graph.revision,"resources":graph.data.resources.len(),"sourceSha256":source_hash,"imported":true,"previewImage":false,"apmodRoundtrip":true,"presetChecked":true,"workshopIdentityChecked":true,"gameDeployed":false,"layouts":1,"regions":2})).unwrap()).unwrap();
}
