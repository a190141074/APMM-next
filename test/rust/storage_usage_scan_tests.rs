//! 独立扫描夹具保存在工作盘，不改变应用和游戏数据。
#[path = "../../src-tauri/src/storage_usage_scan.rs"]
mod scanner;
use std::{fs, path::PathBuf};
fn fixture(label: &str) -> PathBuf {
    let base = std::env::var_os("APMM_STORAGE_TEST_ROOT").expect("必须指定工作盘夹具目录");
    let base = PathBuf::from(base);
    #[cfg(windows)]
    let base = PathBuf::from(base.to_string_lossy().replace('/', "\\"));
    let path = base.join(format!(
        "{label}-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    fs::create_dir_all(&path).unwrap();
    path
}
#[test]
fn storage_usage_counts_logical_bytes_without_writing_to_the_root() {
    let root = fixture("bytes");
    fs::create_dir(root.join("nested")).unwrap();
    fs::write(root.join("a"), b"abc").unwrap();
    fs::write(root.join("nested/b"), b"12345").unwrap();
    let value = scanner::scan(&root, &[root.clone()], &mut vec![]);
    assert_eq!((value.bytes, value.files, value.error_count), (8, 2, 0));
    assert_eq!(fs::read(root.join("a")).unwrap(), b"abc");
    assert_eq!(value.state, "ready");
}
#[test]
fn storage_usage_missing_root_is_explicit_and_never_created() {
    let root = fixture("missing").join("gone");
    let value = scanner::scan(&root, &[root.clone()], &mut vec![]);
    assert_eq!(value.state, "missing");
    assert!(!value.can_reveal);
    assert!(!root.exists());
}
#[test]
fn storage_usage_overlapping_and_duplicate_roots_count_once() {
    let root = fixture("overlap");
    let child = root.join("child");
    fs::create_dir(&child).unwrap();
    fs::write(root.join("a"), b"abc").unwrap();
    fs::write(child.join("b"), b"12345").unwrap();
    let roots = vec![root.clone(), child.clone(), child.join(".")];
    let mut seen = vec![];
    let scans: Vec<_> = roots
        .iter()
        .map(|p| scanner::scan(p, &roots, &mut seen))
        .collect();
    assert_eq!(scans.iter().map(|x| x.bytes).sum::<u64>(), 8);
    assert_eq!(scans.iter().map(|x| x.files).sum::<u64>(), 2);
    assert_eq!(scans[2].state, "overlap");
    assert_eq!(scans[2].overlap_roots, 1);
}
#[cfg(windows)]
#[test]
fn storage_usage_extended_windows_path_is_the_same_root() {
    let root = fixture("extended");
    fs::write(root.join("a"), b"abc").unwrap();
    let extended = PathBuf::from(format!(r"\\?\{}", root.display()));
    let roots = vec![root.clone(), extended.clone()];
    let mut seen = vec![];
    let first = scanner::scan(&root, &roots, &mut seen);
    let second = scanner::scan(&extended, &roots, &mut seen);
    assert_eq!(first.bytes + second.bytes, 3);
    assert_eq!(second.state, "overlap");
}
#[cfg(windows)]
#[test]
fn storage_usage_locked_root_is_reported_as_a_read_error() {
    use std::os::windows::fs::OpenOptionsExt;
    let root = fixture("locked");
    fs::write(root.join("a"), b"abc").unwrap();
    let _lock = fs::OpenOptions::new()
        .read(true)
        .share_mode(0)
        .custom_flags(0x02000000)
        .open(&root)
        .unwrap();
    let value = scanner::scan(&root, &[root.clone()], &mut vec![]);
    assert!(value.error_count > 0);
    assert_ne!(value.state, "ready");
    assert!(!value.errors.is_empty());
}
#[test]
fn storage_usage_deleted_file_and_not_a_directory_are_not_successful_zero() {
    let root = fixture("read-error");
    fs::write(root.join("file"), b"file").unwrap();
    let missing_under_file = root.join("file/child");
    let value = scanner::scan(
        &missing_under_file,
        &[missing_under_file.clone()],
        &mut vec![],
    );
    assert_eq!(value.state, "error");
    assert_eq!(value.error_count, 1);
    assert!(!value.errors.is_empty());
}
#[cfg(windows)]
#[test]
fn storage_usage_junction_root_and_descendant_are_skipped() {
    let root = fixture("junction");
    let outside = fixture("outside");
    fs::write(outside.join("secret"), b"not-owned").unwrap();
    let link = root.join("link");
    let status = std::process::Command::new("cmd")
        .args(["/C", "mklink", "/J"])
        .arg(&link)
        .arg(&outside)
        .status()
        .unwrap();
    assert!(status.success(), "junction 夹具必须成功创建");
    let value = scanner::scan(&root, &[root.clone()], &mut vec![]);
    assert_eq!((value.files, value.bytes, value.skipped_links), (0, 0, 1));
    let value = scanner::scan(&link, &[link.clone()], &mut vec![]);
    assert_eq!(value.state, "link");
    assert!(!value.can_reveal);
    let value = scanner::scan(&link.join("secret"), &[link.join("secret")], &mut vec![]);
    assert_eq!(value.state, "link");
    assert_eq!(value.bytes, 0);
}
#[cfg(unix)]
#[test]
fn storage_usage_symlink_loop_and_external_target_are_skipped() {
    let root = fixture("symlink");
    std::os::unix::fs::symlink(&root, root.join("loop")).unwrap();
    let value = scanner::scan(&root, &[root.clone()], &mut vec![]);
    assert_eq!((value.files, value.skipped_links), (0, 1));
}
