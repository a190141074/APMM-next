//! 修改日期：2026-11-28。核对双头校验与中文、CP437 和合法数据描述符的兼容边界。
use super::*;
use std::io::{Cursor, Read, Write};
use zip::{write::SimpleFileOptions, ZipWriter};

fn archive(name: &str) -> Vec<u8> {
    let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
    writer
        .start_file(name, SimpleFileOptions::default())
        .unwrap();
    writer.write_all(b"payload").unwrap();
    writer.finish().unwrap().into_inner()
}

fn record(bytes: &[u8], signature: &[u8; 4]) -> usize {
    bytes
        .windows(4)
        .position(|value| value == signature)
        .unwrap()
}

fn assert_payload(bytes: Vec<u8>, expected_name: &str) {
    let mut archive = open(Cursor::new(bytes)).unwrap();
    let mut file = archive.by_index(0).unwrap();
    assert_eq!(file.name().unwrap(), expected_name);
    let mut payload = Vec::new();
    file.read_to_end(&mut payload).unwrap();
    assert_eq!(payload, b"payload");
}

#[test]
fn header_check_preserves_utf8_and_cp437_filenames() {
    assert_payload(archive("角色/中文.png"), "角色/中文.png");
    let mut bytes = archive("cafe.txt");
    let central = record(&bytes, b"PK\x01\x02");
    for (flags, name) in [(6, 30), (central + 8, central + 46)] {
        let value = u16::from_le_bytes(bytes[flags..flags + 2].try_into().unwrap()) & !0x800;
        bytes[flags..flags + 2].copy_from_slice(&value.to_le_bytes());
        bytes[name..name + 8].copy_from_slice(b"caf\x82.txt");
    }
    assert_payload(bytes, "café.txt");
}

fn with_data_descriptor() -> Vec<u8> {
    let mut bytes = archive("data.txt");
    let central = record(&bytes, b"PK\x01\x02");
    let mut descriptor = b"PK\x07\x08".to_vec();
    descriptor.extend_from_slice(&bytes[14..26]);
    for flags in [6, central + 8] {
        let value = u16::from_le_bytes(bytes[flags..flags + 2].try_into().unwrap()) | 8;
        bytes[flags..flags + 2].copy_from_slice(&value.to_le_bytes());
    }
    // 数据描述符尚未写出时，本地头的 CRC 和大小为零是合法状态。
    bytes[14..26].fill(0);
    bytes.splice(central..central, descriptor);
    let end = record(&bytes, b"PK\x05\x06");
    bytes[end + 16..end + 20].copy_from_slice(&((central + 16) as u32).to_le_bytes());
    bytes
}

#[test]
fn header_check_accepts_pending_data_descriptor_and_rejects_nonzero_mismatch() {
    let bytes = with_data_descriptor();
    assert_payload(bytes.clone(), "data.txt");
    let mut invalid = bytes;
    invalid[14] = 1;
    assert!(open(Cursor::new(invalid)).is_err());
}

#[test]
fn header_check_rejects_path_and_compression_substitution() {
    let original = archive("good.txt");
    let mut path = original.clone();
    path[30..38].copy_from_slice(b"evil.txt");
    assert!(open(Cursor::new(path)).is_err());
    let mut compression = original;
    compression[8..10].copy_from_slice(&99u16.to_le_bytes());
    assert!(open(Cursor::new(compression)).is_err());
}

#[test]
fn header_check_rejects_local_entry_omitted_from_central_directory() {
    let mut bytes = archive("good.txt");
    let central = record(&bytes, b"PK\x01\x02");
    let hidden = archive("hidden.txt");
    let local_end = record(&hidden, b"PK\x01\x02");
    // 中央目录只列出 good.txt，流式读取仍可在两者之间发现隐藏的本地条目。
    bytes.splice(central..central, hidden[..local_end].iter().copied());
    let end = record(&bytes, b"PK\x05\x06");
    bytes[end + 16..end + 20].copy_from_slice(&((central + local_end) as u32).to_le_bytes());
    assert_eq!(ZipArchive::new(Cursor::new(&bytes)).unwrap().len(), 1);
    assert!(open(Cursor::new(bytes)).is_err());
}

fn with_unicode_paths(local: &[&str], central: &[&str]) -> Vec<u8> {
    let fields = |names: &[&str]| {
        let mut extra = Vec::new();
        for name in names {
            extra.extend_from_slice(&0x7075u16.to_le_bytes());
            extra.extend_from_slice(&((name.len() + 5) as u16).to_le_bytes());
            extra.push(1);
            // caf\x82.txt 的 CRC32 将 UnicodePath 绑定到原始 CP437 名称。
            extra.extend_from_slice(&0xa097_6e8fu32.to_le_bytes());
            extra.extend_from_slice(name.as_bytes());
        }
        extra
    };
    let mut bytes = archive("cafe.txt");
    let directory = record(&bytes, b"PK\x01\x02");
    assert_eq!(&bytes[28..30], &[0, 0]);
    assert_eq!(&bytes[directory + 30..directory + 32], &[0, 0]);
    for (flags, name) in [(6, 30), (directory + 8, directory + 46)] {
        let value = u16::from_le_bytes(bytes[flags..flags + 2].try_into().unwrap()) & !0x800;
        bytes[flags..flags + 2].copy_from_slice(&value.to_le_bytes());
        bytes[name..name + 8].copy_from_slice(b"caf\x82.txt");
    }
    let local = fields(local);
    let central = fields(central);
    bytes[28..30].copy_from_slice(&(local.len() as u16).to_le_bytes());
    bytes[directory + 30..directory + 32].copy_from_slice(&(central.len() as u16).to_le_bytes());
    bytes.splice(directory + 54..directory + 54, central.iter().copied());
    bytes.splice(38..38, local.iter().copied());
    let end = record(&bytes, b"PK\x05\x06");
    let size = u32::from_le_bytes(bytes[end + 12..end + 16].try_into().unwrap());
    bytes[end + 12..end + 16].copy_from_slice(&(size + central.len() as u32).to_le_bytes());
    bytes[end + 16..end + 20].copy_from_slice(&((directory + local.len()) as u32).to_le_bytes());
    bytes
}

#[test]
fn header_check_preserves_unicode_path_and_rejects_conflicting_or_duplicate_fields() {
    assert_payload(with_unicode_paths(&["café.txt"], &["café.txt"]), "café.txt");
    assert!(open(Cursor::new(with_unicode_paths(
        &["evil.txt"],
        &["café.txt"]
    )))
    .is_err());
    for (local, central) in [
        (vec!["café.txt", "café.txt"], vec!["café.txt"]),
        (vec!["café.txt"], vec!["café.txt", "café.txt"]),
    ] {
        assert!(open(Cursor::new(with_unicode_paths(&local, &central))).is_err());
    }
}

#[test]
fn header_check_rejects_truncated_archive() {
    let mut bytes = archive("data.txt");
    bytes.truncate(bytes.len() - 12);
    assert!(open(Cursor::new(bytes)).is_err());
}
