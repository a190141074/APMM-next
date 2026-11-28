//! 作品资料的旧数据、树引用与来源合并回归测试。
//! 修改日期：2026-11-28。适配 ZIP 名称解码结果并保留资料往返断言。
use super::*;
use crate::management_types::Provenance;
use crate::publication::{PublicationInfo, PublicationPart};

fn part(id: &str, parent: &str) -> PublicationPart {
    PublicationPart {
        id: id.into(),
        title: id.into(),
        parent_id: parent.into(),
        ..Default::default()
    }
}

#[test]
fn author_publication_legacy_fields_and_camel_case() {
    let mut metadata = serde_json::to_value(AuthorMetadata::default()).unwrap();
    for field in ["readme", "parts"] {
        metadata.as_object_mut().unwrap().remove(field);
    }
    let old: AuthorMetadata = serde_json::from_value(metadata).unwrap();
    assert!(old.readme.is_empty() && old.parts.is_empty());
    let mut file = serde_json::to_value(AuthorFile::default()).unwrap();
    file.as_object_mut().unwrap().remove("partId");
    assert!(serde_json::from_value::<AuthorFile>(file)
        .unwrap()
        .part_id
        .is_empty());
    let file = AuthorFile {
        part_id: "portrait".into(),
        ..Default::default()
    };
    assert_eq!(serde_json::to_value(file).unwrap()["partId"], "portrait");
}

#[test]
fn author_publication_rejects_cycles_deleted_parts_and_image_membership() {
    let mut draft = AuthorDraft::default();
    draft.metadata.parts = vec![part("base", ""), part("portrait", "base")];
    draft.files.push(AuthorFile {
        id: uuid::Uuid::new_v4().to_string(),
        part_id: "portrait".into(),
        ..Default::default()
    });
    assert!(publication::validate(&draft).is_ok());
    draft.metadata.parts.pop();
    assert!(publication::validate(&draft).is_err());
    draft.files.clear();
    draft.metadata.parts = vec![part("a", "b"), part("b", "a")];
    assert!(publication::validate(&draft).is_err());
    draft.metadata.parts.clear();
    draft.images.push(AuthorFile {
        id: uuid::Uuid::new_v4().to_string(),
        source_name: "cover.png".into(),
        canonical: "UT_HandCard_10001".into(),
        sha256: "0".repeat(64),
        bytes: 1,
        ..Default::default()
    });
    assert!(publication::validate(&draft).is_err());
}

#[test]
fn author_publication_reuse_preserves_manual_edits_and_rejects_conflicting_sources() {
    let source = Provenance {
        author: "源作者".into(),
        artist: "源画师".into(),
        version: "1".into(),
        publication: Some(PublicationInfo {
            title: "源标题".into(),
            description: "源简介".into(),
            readme: "源说明".into(),
            parts: vec![part("base", "")],
            ..Default::default()
        }),
        part_id: "base".into(),
        ..Default::default()
    };
    let mut draft = AuthorDraft::default();
    draft.metadata.title = "手改标题".into();
    draft.metadata.readme = "手改说明".into();
    draft.metadata.author = "手改署名".into();
    publication::reuse(&mut draft, &[source.clone(), source.clone()]).unwrap();
    assert_eq!(draft.metadata.title, "手改标题");
    assert_eq!(draft.metadata.readme, "手改说明");
    assert_eq!(draft.metadata.author, "手改署名");
    assert_eq!(draft.metadata.artist, "源画师");
    assert_eq!(
        draft.metadata.parts,
        source.publication.as_ref().unwrap().parts
    );
    let mut other = source.clone();
    other.publication.as_mut().unwrap().title = "另一作品".into();
    assert!(publication::reuse(&mut draft, &[source.clone(), other]).is_err());
    let mut other = source.clone();
    other.author = "另一作者".into();
    assert!(publication::reuse(&mut draft, &[source, other]).is_err());
}

#[test]
fn author_publication_utf8_and_serialized_metadata_limits() {
    let mut draft = AuthorDraft::default();
    draft.metadata.readme = "说".repeat(10_922);
    assert!(publication::validate(&draft).is_ok());
    draft.metadata.readme.push('说');
    assert!(publication::validate(&draft).is_err());
    draft.metadata.readme.clear();
    draft.metadata.change_note = "x".repeat(256 * 1024);
    assert!(publication::validate(&draft).is_err());
}

#[test]
#[ignore = "需要独立 ASTRAL_DEV_DATA_DIR，使用 --include-ignored 验收"]
fn author_publication_reuses_verified_images_in_author_blobs() {
    assert!(std::env::var("ASTRAL_DEV_DATA_DIR").is_ok());
    let image = crate::publication::put_image(PLACEHOLDER_PNG, "cover.png").unwrap();
    let mut draft = AuthorDraft::default();
    let source = Provenance {
        publication: Some(PublicationInfo {
            images: vec![image.clone()],
            ..Default::default()
        }),
        ..Default::default()
    };
    publication::reuse(&mut draft, &[source]).unwrap();
    assert!(draft.files.is_empty());
    assert_eq!(draft.images.len(), 1);
    assert!(draft.images[0].canonical.is_empty() && draft.images[0].part_id.is_empty());
    assert_eq!(
        fs::read(store::blob(&draft.images[0].sha256).unwrap()).unwrap(),
        PLACEHOLDER_PNG
    );
    draft.metadata.title = "图片完整性".into();
    draft.metadata.description = "预检必须读取真实附件".into();
    draft.metadata.version = "1".into();
    draft.metadata_only = true;
    let blob = store::blob(&image.sha256).unwrap();
    fs::write(&blob, b"corrupt").unwrap();
    let error = snapshot::create(
        draft,
        &AuthorWork {
            published: Some(crate::workshop::Work::default()),
            id: uuid::Uuid::new_v4().to_string(),
            ..Default::default()
        },
    )
    .unwrap_err();
    fs::write(&blob, PLACEHOLDER_PNG).unwrap();
    assert!(error.contains("草稿资源已变化"), "{error}");
}

#[test]
#[ignore = "需要独立 ASTRAL_DEV_DATA_DIR，使用 --include-ignored 验收"]
fn author_publication_offline_roundtrip_over_64k_and_rejects_dangling_references() {
    assert!(std::env::var("ASTRAL_DEV_DATA_DIR").is_ok());
    let stage = crate::staging::create("author-publication-roundtrip").unwrap();
    let mut draft = store::author_new(None).unwrap();
    draft.metadata = AuthorMetadata {
        title: "往返作品".into(),
        description: "完整资料".into(),
        version: "1".into(),
        readme: "说".repeat(10_000),
        parts: (0..32)
            .map(|index| PublicationPart {
                id: format!("part_{index}"),
                title: format!("子包{index}"),
                description: "x".repeat(2048),
                parent_id: if index == 0 {
                    String::new()
                } else {
                    "part_0".into()
                },
            })
            .collect(),
        ..Default::default()
    };
    let mut payload = sources::file(
        "payload.png".into(),
        "UT_HandCard_10001".into(),
        PLACEHOLDER_PNG,
    )
    .unwrap();
    payload.part_id = "part_31".into();
    draft.files.push(payload);
    draft
        .images
        .push(sources::file("cover.png".into(), String::new(), PLACEHOLDER_PNG).unwrap());
    {
        let _guard = store::lock().unwrap();
        let mut state = store::load().unwrap();
        *store::draft_mut(&mut state, &draft.id).unwrap() = draft.clone();
        store::save(&state).unwrap();
    }
    let draft = store::author_save(draft).unwrap();
    let mut deleted = draft.clone();
    deleted.metadata.parts.pop();
    assert!(store::author_save(deleted).is_err());
    let work = AuthorWork {
        id: uuid::Uuid::new_v4().to_string(),
        ..Default::default()
    };
    let snapshot = snapshot::create(draft.clone(), &work).unwrap();
    let archive = snapshot::path(&snapshot.preview.id)
        .unwrap()
        .join("upload.zip");
    let mut zip = zip::ZipArchive::new(fs::File::open(&archive).unwrap()).unwrap();
    assert!(zip.by_name("submission.json").unwrap().size() > 65_536);
    let target = store::author_new(None).unwrap();
    let restored = offline::import(&target.id, &archive).unwrap().unwrap();
    assert_eq!(restored.metadata, draft.metadata);
    assert_eq!(restored.files[0].part_id, "part_31");
    assert_eq!(restored.images[0].sha256, draft.images[0].sha256);
    assert!(restored.images[0].canonical.is_empty() && restored.images[0].part_id.is_empty());
    let broken = stage.join("dangling.zip");
    let mut output = zip::ZipWriter::new(fs::File::create(&broken).unwrap());
    for index in 0..zip.len() {
        let mut entry = zip.by_index(index).unwrap();
        let name = entry.name().unwrap().into_owned();
        let mut bytes = Vec::new();
        entry.read_to_end(&mut bytes).unwrap();
        if name == "submission.json" {
            let mut value: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
            value["files"][0]["partId"] = "missing".into();
            bytes = serde_json::to_vec(&value).unwrap();
        }
        output
            .start_file(name, zip::write::SimpleFileOptions::default())
            .unwrap();
        output.write_all(&bytes).unwrap();
    }
    output.finish().unwrap();
    let empty = store::author_new(None).unwrap();
    assert!(offline::import(&empty.id, &broken).is_err());
    let saved = store::author_state()
        .unwrap()
        .drafts
        .into_iter()
        .find(|item| item.id == empty.id)
        .unwrap();
    assert!(saved.files.is_empty() && saved.metadata.parts.is_empty());
}
