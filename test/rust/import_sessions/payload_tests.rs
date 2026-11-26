//! 以真实 PNG 验证包会话的跨重启载荷和不含密码的恢复边界。
use crate::*;
use serde_json::json;
#[test]
fn package_payload_survives_queue_loss_and_refuses_tampering() {
    let root = crate::staging::create("import-payload-test").unwrap();
    let input = root.join("cursor_up.png");
    image::RgbaImage::from_pixel(2, 2, image::Rgba([21, 42, 63, 255]))
        .save(&input)
        .unwrap();
    let queue = Arc::new(Mutex::new(None));
    crate::packages::test_session_queue(&queue, &input).unwrap();
    let preview = crate::packages::test_queue_identity(&queue);
    let directory = root.join("saved");
    ensure_dir(&directory).unwrap();
    crate::packages::save_session_queue(&preview, &directory, &queue).unwrap();
    let raw = fs::read_to_string(directory.join("queue.json")).unwrap();
    for word in ["password", "decryptionKey", "previewUrl"] {
        assert!(!raw.contains(word));
    }
    *queue.lock().unwrap() = None;
    crate::packages::restore_session_queue(&preview, &directory, &queue).unwrap();
    assert_eq!(crate::packages::test_queue_identity(&queue), preview);
    fs::write(directory.join("payload/00000.png"), b"modified").unwrap();
    assert!(crate::packages::restore_session_queue(&preview, &directory, &queue).is_err());
    let mut saved: serde_json::Value = serde_json::from_str(&raw).unwrap();
    saved["files"][0]["payload"] = json!("../../outside.png");
    fs::write(
        directory.join("queue.json"),
        serde_json::to_vec(&saved).unwrap(),
    )
    .unwrap();
    assert!(crate::packages::restore_session_queue(&preview, &directory, &queue).is_err());
}
