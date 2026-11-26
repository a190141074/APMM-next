//! 恢复计划只检查隔离目录，不覆盖来源、当前索引或既有安全点。
use crate::*;

fn fixture() -> PathBuf {
    let work = std::env::var_os("APMM_WORK_DIR").expect("恢复测试必须设置工作盘");
    let root = PathBuf::from(work)
        .join("startup-preflight")
        .join(uuid::Uuid::new_v4().to_string());
    fs::create_dir_all(&root).unwrap();
    root
}

fn source(root: &Path, relative: &str, contents: &[u8]) -> PathBuf {
    let data = root.join("source");
    let file = data.join("vault/heroes/candidate.png");
    fs::create_dir_all(file.parent().unwrap()).unwrap();
    fs::write(&file, contents).unwrap();
    let hash = format!("{:x}", Sha256::digest(contents));
    let raw = serde_json::json!({"version":1,"heroes":{"101":{"sections":{"busts":{"resources":{"hero":{"activeHash":null,"files":[{"hash":hash,"relPath":relative}]}}}}}}});
    fs::write(data.join("library.json"), serde_json::to_vec(&raw).unwrap()).unwrap();
    data
}

#[test]
fn startup_preflight_includes_safety_point_and_preserves_all_materials() {
    let root = fixture();
    let source = source(&root, "heroes/candidate.png", b"source-payload");
    let target = root.join("target");
    fs::create_dir_all(target.join("safety-points/only-one")).unwrap();
    fs::write(target.join("library.json"), b"{damaged-current").unwrap();
    let point = target.join("safety-points/only-one/keep.bin");
    fs::write(&point, vec![7; 65536]).unwrap();
    let before_source = fs::read(source.join("library.json")).unwrap();
    let plan = super::preflight::preflight_at(&source, &target, Ok(u64::MAX));
    assert!(plan.ready, "{:?}", plan.checks);
    assert!(
        plan.required_bytes >= plan.bytes * 2 + 65536,
        "安全点与暂存必须纳入计划空间"
    );
    assert!(plan.source_protected && plan.safety_points_protected);
    assert!(!plan.source_identity.is_empty() && !plan.destination_identity.is_empty());
    assert_eq!(
        fs::read(source.join("library.json")).unwrap(),
        before_source
    );
    assert_eq!(
        fs::read(target.join("library.json")).unwrap(),
        b"{damaged-current"
    );
    assert_eq!(fs::read(point).unwrap(), vec![7; 65536]);
    assert_eq!(
        fs::read_dir(&target).unwrap().count(),
        2,
        "预检不得新建恢复记录或淘汰安全点"
    );
}

#[test]
fn startup_preflight_rejects_missing_changed_and_escaping_candidates() {
    for kind in ["missing", "changed", "escape"] {
        let root = fixture();
        let relative = if kind == "escape" {
            "../outside.png"
        } else {
            "heroes/candidate.png"
        };
        let source = source(&root, relative, b"original");
        let path = source.join("vault/heroes/candidate.png");
        if kind == "missing" {
            fs::remove_file(&path).unwrap();
        }
        if kind == "changed" {
            fs::write(&path, b"changed").unwrap();
        }
        let target = root.join("target");
        fs::create_dir_all(&target).unwrap();
        let plan = super::preflight::preflight_at(&source, &target, Ok(u64::MAX));
        assert!(!plan.ready, "必须拒绝 {kind}");
        assert!(plan.checks.iter().any(|c| !c.ok));
    }
}

#[test]
fn startup_preflight_rejects_future_schema_overlap_and_insufficient_space() {
    let root = fixture();
    let source = source(&root, "heroes/candidate.png", b"payload");
    let target = root.join("target");
    fs::create_dir_all(&target).unwrap();
    assert!(!super::preflight::preflight_at(&source, &target, Ok(0)).ready);
    assert!(!super::preflight::preflight_at(&source, &target, Err("无法查询空间".into())).ready);
    assert!(!super::preflight::preflight_at(&source, &source, Ok(u64::MAX)).ready);
    let nested = source.join("nested");
    fs::create_dir_all(&nested).unwrap();
    assert!(!super::preflight::preflight_at(&source, &nested, Ok(u64::MAX)).ready);
    assert!(!super::preflight::preflight_at(&nested, &source, Ok(u64::MAX)).ready);
    fs::write(source.join("library.json"), r#"{"version":999}"#).unwrap();
    assert!(!super::preflight::preflight_at(&source, &target, Ok(u64::MAX)).ready);
}

#[test]
fn startup_preflight_rejects_dangling_active_reference_and_invalid_hash() {
    for invalid_hash in [false, true] {
        let root = fixture();
        let source = source(&root, "heroes/candidate.png", b"payload");
        let target = root.join("target");
        fs::create_dir_all(&target).unwrap();
        let index = source.join("library.json");
        let mut library: serde_json::Value =
            serde_json::from_slice(&fs::read(&index).unwrap()).unwrap();
        let resource = &mut library["heroes"]["101"]["sections"]["busts"]["resources"]["hero"];
        if invalid_hash {
            resource["files"][0]["hash"] = "invalid".into();
        } else {
            resource["activeHash"] = "missing-reference".into();
        }
        fs::write(&index, serde_json::to_vec(&library).unwrap()).unwrap();
        assert!(!super::preflight::preflight_at(&source, &target, Ok(u64::MAX)).ready);
    }
}

#[test]
fn startup_preflight_rejects_linked_source_or_destination_without_following_it() {
    let root = fixture();
    let source = source(&root, "heroes/candidate.png", b"payload");
    let target = root.join("target");
    fs::create_dir_all(&target).unwrap();
    let linked = root.join("linked");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let status = std::process::Command::new("cmd.exe")
            .args(["/c", "mklink", "/J"])
            .arg(&linked)
            .arg(&source)
            .creation_flags(0x08000000)
            .status()
            .unwrap();
        assert!(status.success());
    }
    #[cfg(unix)]
    std::os::unix::fs::symlink(&source, &linked).unwrap();
    assert!(!super::preflight::preflight_at(&linked, &target, Ok(u64::MAX)).ready);
    assert!(!super::preflight::preflight_at(&target, &linked, Ok(u64::MAX)).ready);
    assert!(source.join("vault/heroes/candidate.png").is_file());
}
