use super::*;
#[test]
fn gesture_waits_until_system_threshold() {
    assert_eq!(
        gesture_decision(true, false, true, 3, 3, 4, 4),
        GestureDecision::Wait
    );
    assert_eq!(
        gesture_decision(true, false, true, 4, 0, 4, 4),
        GestureDecision::Start
    );
    assert_eq!(
        gesture_decision(true, false, true, 0, -4, 4, 4),
        GestureDecision::Start
    );
}
#[test]
fn release_escape_and_focus_cancel() {
    assert_eq!(
        gesture_decision(false, false, true, 10, 0, 4, 4),
        GestureDecision::Cancel("left button released")
    );
    assert_eq!(
        gesture_decision(true, true, true, 10, 0, 4, 4),
        GestureDecision::Cancel("Escape")
    );
    assert_eq!(
        gesture_decision(true, false, false, 10, 0, 4, 4),
        GestureDecision::Cancel("window lost focus")
    );
}
#[test]
fn hdrop_contains_unicode_path_and_double_nul() {
    let bytes = make_hdrop(Path::new(r"C:\测试\mod.png"));
    assert_eq!(u32::from_le_bytes(bytes[0..4].try_into().unwrap()), 20);
    assert_eq!(u32::from_le_bytes(bytes[16..20].try_into().unwrap()), 1);
    assert_eq!(&bytes[bytes.len() - 4..], &[0, 0, 0, 0]);
}
#[test]
fn shell_path_removes_extended_prefix() {
    assert_eq!(
        shell_path(Path::new(r"\\?\C:\mods\a.png")).unwrap(),
        PathBuf::from(r"C:\mods\a.png")
    );
    assert_eq!(
        shell_path(Path::new(r"\\?\UNC\server\share\a.png")).unwrap(),
        PathBuf::from(r"\\server\share\a.png")
    );
}
