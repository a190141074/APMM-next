use super::*;
#[test]
fn incremental_watch_overflow_and_malformed_require_full_scan() {
    assert!(decode(Path::new("root"), &[]).full);
    assert!(decode(Path::new("root"), &[0; 3]).full);
    let name = "folder\\image.png"
        .encode_utf16()
        .flat_map(u16::to_le_bytes)
        .collect::<Vec<_>>();
    let mut bytes = vec![0; 12];
    bytes[8..12].copy_from_slice(&(name.len() as u32).to_le_bytes());
    bytes.extend(name);
    let event = decode(Path::new("root"), &bytes);
    assert!(!event.full);
    assert_eq!(event.paths.len(), 1);
}
