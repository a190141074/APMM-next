//! 公开作品与实际候选资料之间的附件和归属契约。
use super::*;
use crate::publication::{PublicationInfo, PublicationPart};

fn part() -> PublicationPart {
    PublicationPart {
        id: "portrait".into(),
        title: "立绘".into(),
        ..Default::default()
    }
}
fn work() -> Work {
    Work {
        title: "作品".into(),
        description: "简介".into(),
        readme: "使用说明".into(),
        author: "作者".into(),
        artist: "画师".into(),
        parts: vec![part()],
        cover: "cover.png".into(),
        previews: vec!["preview.png".into()],
        files: vec![WorkFile {
            name: "payload.png".into(),
            canonical: "UT_HandCard_10001".into(),
            part_id: "portrait".into(),
            ..Default::default()
        }],
        images: ["cover.png", "preview.png"]
            .into_iter()
            .map(|name| WorkFile {
                name: name.into(),
                sha256: sha256_bytes(PLACEHOLDER_PNG),
                bytes: PLACEHOLDER_PNG.len() as u64,
                ..Default::default()
            })
            .collect(),
        ..Default::default()
    }
}
#[test]
fn workshop_publication_legacy_and_camel_case_defaults() {
    let mut wire = serde_json::to_value(Work::default()).unwrap();
    for key in ["readme", "parts", "images"] {
        wire.as_object_mut().unwrap().remove(key);
    }
    let old: Work = serde_json::from_value(wire).unwrap();
    assert!(old.readme.is_empty() && old.parts.is_empty() && old.images.is_empty());
    let mut wire = serde_json::to_value(WorkFile::default()).unwrap();
    wire.as_object_mut().unwrap().remove("partId");
    assert!(serde_json::from_value::<WorkFile>(wire)
        .unwrap()
        .part_id
        .is_empty());
}
#[test]
fn workshop_publication_validates_image_names_sizes_hashes_and_separate_payloads() {
    let mut work = work();
    assert!(publication::validate(&work).is_ok());
    assert!(publication::validate_image_bytes(&work, "cover.png", PLACEHOLDER_PNG).is_ok());
    work.images[0].bytes += 1;
    assert!(publication::validate_image_bytes(&work, "cover.png", PLACEHOLDER_PNG).is_err());
    work.images[0].bytes -= 1;
    work.images[0].sha256 = "0".repeat(64);
    assert!(publication::validate_image_bytes(&work, "cover.png", PLACEHOLDER_PNG).is_err());
    work.images[0].part_id = "portrait".into();
    assert!(publication::validate(&work).is_err());
    work.images[0].part_id.clear();
    work.images[0].canonical = "UT_HandCard_10001".into();
    assert!(publication::validate(&work).is_err());
    work.images[0].canonical.clear();
    work.images.reverse();
    assert!(publication::validate(&work).is_err());
    work.images.clear();
    assert!(publication::validate_image_bytes(&work, "cover.png", PLACEHOLDER_PNG).is_ok());
    assert!(publication::validate_image_bytes(&work, "payload.png", PLACEHOLDER_PNG).is_err());
    work.parts.clear();
    assert!(publication::validate(&work).is_err());
}

#[test]
fn workshop_publication_info_uses_original_image_display_names() {
    let mut work = work();
    work.images[0].source_name = "原始封面.png".into();
    work.images[1].source_name = "原始附图.png".into();

    let publication = publication::info(&work);

    assert_eq!(
        publication
            .images
            .iter()
            .map(|image| image.name.as_str())
            .collect::<Vec<_>>(),
        ["原始封面.png", "原始附图.png"]
    );
}

#[test]
fn workshop_publication_allows_shared_content_addressed_image_paths() {
    let mut work = work();
    work.cover = "same-content.png".into();
    work.previews = vec!["same-content.png".into()];
    work.images = ["原始封面.png", "原始附图.png"]
        .into_iter()
        .map(|source_name| WorkFile {
            name: "same-content.png".into(),
            source_name: source_name.into(),
            sha256: sha256_bytes(PLACEHOLDER_PNG),
            bytes: PLACEHOLDER_PNG.len() as u64,
            ..Default::default()
        })
        .collect();

    assert!(publication::validate(&work).is_ok());
}

#[test]
fn workshop_publication_candidate_copies_all_fields_and_keeps_existing_info() {
    let work = work();
    let publication = publication::info(&work);
    let incoming = publication::candidate(&work, &work.files[0], &publication).unwrap();
    assert_eq!(incoming.provenance.author, work.author);
    assert_eq!(incoming.provenance.artist, work.artist);
    assert_eq!(
        incoming.provenance.publication.as_ref().unwrap(),
        &publication
    );
    assert_eq!(incoming.provenance.part_id, "portrait");
    let mut existing = crate::management_types::CandidateInfo {
        note: "本机备注".into(),
        provenance: crate::management_types::Provenance {
            author: "手改作者".into(),
            publication: Some(PublicationInfo {
                title: "本地作品".into(),
                ..Default::default()
            }),
            ..Default::default()
        },
    };
    existing.fill_empty(&incoming);
    assert_eq!(existing.note, "本机备注");
    assert_eq!(existing.provenance.author, "手改作者");
    assert_eq!(
        existing.provenance.publication.as_ref().unwrap().title,
        "本地作品"
    );
    assert!(existing.provenance.part_id.is_empty());
    let mut empty = crate::management_types::CandidateInfo::default();
    empty.fill_empty(&incoming);
    assert_eq!(empty.provenance.publication, Some(publication));
    assert_eq!(empty.provenance.part_id, "portrait");
}

#[test]
#[ignore = "需要独立 ASTRAL_DEV_DATA_DIR，使用 --include-ignored 验收"]
fn workshop_publication_transaction_assigns_info_without_installing_images() {
    assert!(std::env::var("ASTRAL_DEV_DATA_DIR").is_ok());
    let stage = crate::staging::create("workshop-publication").unwrap();
    let path = stage.join("payload.png");
    fs::write(&path, PLACEHOLDER_PNG).unwrap();
    let mut work = work();
    work.id = uuid::Uuid::new_v4().to_string();
    work.version = "1".into();
    work.files[0].sha256 = sha256_bytes(PLACEHOLDER_PNG);
    work.files[0].bytes = PLACEHOLDER_PNG.len() as u64;
    for image in &work.images {
        crate::publication::put_image(PLACEHOLDER_PNG, &image.name).unwrap();
    }
    let (mut installed, count) =
        install::apply_transaction(&work, &[path.clone()], &Library::default(), &stage, &[])
            .unwrap();
    assert_eq!(count, 1);
    let parsed = work.files[0].parsed().unwrap();
    let resource = get_resource(
        &mut installed,
        &category_of(&parsed.section_key),
        &parsed.hero_id,
        &parsed.section_key,
        &parsed.canonical,
    );
    assert_eq!(resource.files.len(), 1);
    let candidate = &mut resource.files[0];
    assert_eq!(candidate.info.provenance.part_id, "portrait");
    let info = candidate.info.provenance.publication.as_ref().unwrap();
    assert_eq!(info.title, work.title);
    assert_eq!(info.readme, work.readme);
    assert_eq!(info.images.len(), 2);
    candidate.info.note = "本机保留".into();
    candidate
        .info
        .provenance
        .publication
        .as_mut()
        .unwrap()
        .title = "手改作品".into();
    work.title = "远端新标题".into();
    let (mut updated, _) =
        install::apply_transaction(&work, &[path], &installed, &stage, &[]).unwrap();
    let resource = get_resource(
        &mut updated,
        &category_of(&parsed.section_key),
        &parsed.hero_id,
        &parsed.section_key,
        &parsed.canonical,
    );
    assert_eq!(resource.files.len(), 1);
    assert_eq!(resource.files[0].info.note, "本机保留");
    assert_eq!(
        resource.files[0]
            .info
            .provenance
            .publication
            .as_ref()
            .unwrap()
            .title,
        "手改作品"
    );
}
