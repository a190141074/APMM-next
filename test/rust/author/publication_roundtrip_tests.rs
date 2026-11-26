//! 父侧将上一阶段真实候选导出的 apmod 传入本入口，完成 Python→Rust→包→作者往返。
use super::*;

#[test]
#[ignore = "需要 APMM_PUBLICATION_APMOD_PATH 与隔离数据区中的 publication-roundtrip-expected.json"]
fn publication_roundtrip_installed_apmod_reuses_author_publication() {
    assert!(
        std::env::var("ASTRAL_DEV_DATA_DIR").is_ok(),
        "必须设置独立数据目录"
    );
    let package =
        std::env::var("APMM_PUBLICATION_APMOD_PATH").expect("缺少实际安装候选导出的 apmod");
    let expected = std::env::var("APMM_PUBLICATION_EXPECTED_WORK")
        .map(PathBuf::from)
        .unwrap_or_else(|_| data_dir().join("publication-roundtrip-expected.json"));
    let work: crate::workshop::Work = serde_json::from_slice(&fs::read(expected).unwrap()).unwrap();
    let password =
        std::env::var("APMM_PUBLICATION_APMOD_PASSWORD").unwrap_or_else(|_| "fixture".into());
    let draft = store::author_new(None).unwrap();
    let draft = tauri::async_runtime::block_on(sources::author_add_source(
        draft.id, package, password, false,
    ))
    .unwrap();
    assert_eq!(draft.metadata.title, work.title);
    assert_eq!(draft.metadata.description, work.description);
    assert_eq!(draft.metadata.readme, work.readme);
    assert_eq!(draft.metadata.parts, work.parts);
    assert_eq!(draft.metadata.author, work.author);
    assert_eq!(draft.metadata.artist, work.artist);
    assert_eq!(draft.metadata.author_urls, work.author_urls);
    assert_eq!(draft.metadata.artist_urls, work.artist_urls);
    assert_eq!(draft.metadata.source_url, work.source_url);
    assert_eq!(draft.metadata.version, work.version);
    assert_eq!(
        draft.files.len(),
        work.files.len(),
        "明确图片附件不能被 author_package_files 返回为载荷"
    );
    for file in &draft.files {
        let expected = work
            .files
            .iter()
            .find(|item| {
                item.canonical == file.canonical && item.sha256.eq_ignore_ascii_case(&file.sha256)
            })
            .unwrap();
        assert_eq!(file.part_id, expected.part_id);
        assert_eq!(file.source_name, expected.source());
    }
    assert_eq!(draft.images.len(), work.images.len());
    for (image, expected) in draft.images.iter().zip(&work.images) {
        assert!(image.canonical.is_empty() && image.part_id.is_empty());
        assert_eq!(image.source_name, expected.source());
        assert!(image.sha256.eq_ignore_ascii_case(&expected.sha256));
        assert_eq!(image.bytes, expected.bytes);
        let bytes = fs::read(store::blob(&image.sha256).unwrap()).unwrap();
        assert_eq!(sha256_bytes(&bytes), image.sha256);
        crate::workshop::validate_png(&bytes).unwrap();
    }
    store::author_save(draft).unwrap();
}
