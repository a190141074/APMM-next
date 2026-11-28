use super::*;
use std::io::Write;
// 修改日期：2026-11-28。覆盖本地文件头与中央目录不一致的更新包。
fn package(root: &Path, prefix: &str, license: &str) -> std::path::PathBuf {
    let records: Vec<_> = [
        ("astral-mod-manager.exe", b"exe".as_slice()),
        (license, b"license".as_slice()),
    ]
    .into_iter()
    .map(|(path, bytes)| {
        let file = root.join(path);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(&file, bytes).unwrap();
        portable::FileRecord {
            path: path.into(),
            bytes: bytes.len() as u64,
            sha256: portable::hash(&file).unwrap(),
        }
    })
    .collect();
    let manifest = ReleaseManifest {
        schema: 1,
        version: "0.3.40".into(),
        data_schema: 1,
        files: records,
    };
    let archive = root.join("test.zip");
    let mut zip = zip::ZipWriter::new(fs::File::create(&archive).unwrap());
    let options = zip::write::SimpleFileOptions::default();
    for f in &manifest.files {
        zip.start_file(format!("{prefix}{}", f.path), options)
            .unwrap();
        zip.write_all(&fs::read(root.join(&f.path)).unwrap())
            .unwrap();
    }
    zip.start_file(format!("{prefix}release-manifest.json"), options)
        .unwrap();
    zip.write_all(&serde_json::to_vec(&manifest).unwrap())
        .unwrap();
    zip.finish().unwrap();
    archive
}
#[test]
fn nested_and_legacy_flat_packages_keep_manifest_paths() {
    for (prefix, license) in [
        ("APMM-0.3.40/", "licenses/LICENSE.txt"),
        ("APMM/", "licenses/LICENSE.txt"),
        ("", "LICENSE.txt"),
    ] {
        let root = crate::staging::create("unpack-test").unwrap();
        let archive = package(&root, prefix, license);
        let output = root.join("output");
        let manifest = unpack(&archive, &output, "0.3.40").unwrap();
        assert_eq!(fs::read(output.join(license)).unwrap(), b"license");
        precheck(&manifest, "0.3.36", &root).unwrap();
        assert!(precheck(&manifest, "0.3.41", &root).is_err());
        let mut future = manifest;
        future.data_schema = 2;
        assert!(precheck(&future, "0.3.36", &root).is_err());
        crate::staging::remove(root).unwrap();
    }
}
#[test]
fn undeclared_files_are_rejected_before_replacement() {
    let root = crate::staging::create("extra-file-test").unwrap();
    let archive = package(&root, "", "LICENSE.txt");
    let mut zip = zip::ZipWriter::new_append(
        fs::OpenOptions::new()
            .read(true)
            .write(true)
            .open(&archive)
            .unwrap(),
    )
    .unwrap();
    zip.start_file(
        "THIRD_PARTY_NOTICES.md",
        zip::write::SimpleFileOptions::default(),
    )
    .unwrap();
    zip.write_all(b"extra").unwrap();
    zip.finish().unwrap();
    assert!(unpack(&archive, &root.join("output"), "0.3.40").is_err());
    crate::staging::remove(root).unwrap();
}

#[test]
fn local_header_filename_substitution_is_rejected_before_writing() {
    let root = crate::staging::create("header-name-test").unwrap();
    let archive = package(&root, "", "LICENSE.txt");
    let mut bytes = fs::read(&archive).unwrap();
    let original = b"astral-mod-manager.exe";
    let substituted = b"astral-mod-manager.bat";
    assert_eq!(original.len(), substituted.len());
    assert_eq!(&bytes[..4], b"PK\x03\x04");
    assert_eq!(&bytes[30..30 + original.len()], original);
    // 仅改本地文件头，保留中央目录及合法发行摘要，以暴露两处名称解释不一致。
    bytes[30..30 + original.len()].copy_from_slice(substituted);
    fs::write(&archive, bytes).unwrap();
    let output = root.join("output");
    assert!(unpack(&archive, &output, "0.3.40").is_err());
    assert!(!output.join("astral-mod-manager.exe").exists());
    assert!(!output.join("astral-mod-manager.bat").exists());
    fs::create_dir_all(&output).unwrap();
    let installed = output.join("astral-mod-manager.exe");
    fs::write(&installed, b"existing version").unwrap();
    assert!(unpack(&archive, &output, "0.3.40").is_err());
    assert_eq!(fs::read(installed).unwrap(), b"existing version");
    crate::staging::remove(root).unwrap();
}

#[test]
fn local_header_metadata_mismatch_is_rejected_before_writing() {
    for (label, offset) in [("crc", 14usize), ("compressed-size", 18), ("size", 22)] {
        let root = crate::staging::create(&format!("header-{label}-test")).unwrap();
        let archive = package(&root, "", "LICENSE.txt");
        let mut bytes = fs::read(&archive).unwrap();
        assert_eq!(&bytes[..4], b"PK\x03\x04");
        bytes[offset] ^= 1;
        fs::write(&archive, bytes).unwrap();
        let output = root.join("output");
        assert!(
            unpack(&archive, &output, "0.3.40").is_err(),
            "更新包必须拒绝本地文件头中的 {label} 差异"
        );
        assert!(!output.join("astral-mod-manager.exe").exists());
        crate::staging::remove(root).unwrap();
    }
}
