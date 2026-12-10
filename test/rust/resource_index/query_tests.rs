//! 公共反查应保留完整资源、切片来源、原图集及布局使用位置。
use super::*;

#[test]
fn source_and_resource_reverse_queries_retain_layout_and_region_references() {
    let mut data = super::super::catalog::seed().data;
    let key = "card2/UT_Hero_Card2_101";
    data.sources = vec![
        json!({"id":"slice:one","snapshot":"source-a","kind":"sprite","sha256":"a".repeat(64)}),
        json!({"id":"atlas:one","snapshot":"source-a","kind":"atlas","width":4,"height":4,"sha256":"b".repeat(64)}),
    ];
    data.relations = vec![json!({"from":key,"to":"slice:one","kind":"uses"})];
    data.sprite_regions = vec![
        json!({"id":"region:one","atlasKey":"atlas:one","sourceRevision":"source-a","sourceSha256":"b".repeat(64),"rect":[0,0,2,2],"originalSize":[2,2],"offset":[0,0],"rotated":false}),
    ];
    data.layouts = vec![
        json!({"id":"layout:one","revision":"layout-a","nodes":[{"id":"node:one","sourceReference":"slice:one","spriteRegionId":"region:one"}]}),
    ];
    let snapshot = super::super::catalog::build("query-a", 1, data).unwrap();
    for reference in [key, "slice:one", "region:one"] {
        let result = query_snapshot(&snapshot, reference).unwrap();
        assert_eq!(result.catalog_revision, "query-a");
        assert_eq!(result.layouts.len(), 1);
        assert_eq!(result.sprite_regions.len(), 1);
        assert!(result.sources.iter().any(|row| row["id"] == "atlas:one"));
    }
    assert_eq!(
        query_snapshot(&snapshot, "unknown").unwrap().layouts.len(),
        0
    );
}
