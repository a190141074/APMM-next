//! 查重使用细微变色、透明度差异和坏图样本验证识别边界。
use super::fingerprint::*;
use crate::*;
use image::{ImageBuffer, Rgba};
pub(super) fn image_bytes(color: [u8; 4]) -> Vec<u8> {
    let img = ImageBuffer::from_fn(64, 64, |x, y| {
        Rgba([
            color[0].saturating_add((x % 20) as u8),
            color[1].saturating_add((y % 20) as u8),
            color[2],
            color[3],
        ])
    });
    let mut out = Cursor::new(Vec::new());
    image::DynamicImage::ImageRgba8(img)
        .write_to(&mut out, image::ImageFormat::Png)
        .unwrap();
    out.into_inner()
}
#[test]
fn similarity_keeps_subtle_color_changes_and_distinguishes_pixel_identity() {
    let a = calculate(&image_bytes([80, 90, 100, 255])).unwrap();
    let same = calculate(&image_bytes([80, 90, 100, 255])).unwrap();
    let b = calculate(&image_bytes([81, 90, 100, 255])).unwrap();
    assert_eq!(a.pixels, same.pixels);
    assert_ne!(a.pixels, b.pixels);
    assert!(similarity(&a, &b) >= 95.0);
}
#[test]
fn similarity_checks_color_and_alpha_when_structure_hash_is_equal() {
    let a = calculate(&image_bytes([20, 25, 200, 255])).unwrap();
    let other_color = calculate(&image_bytes([200, 25, 20, 255])).unwrap();
    let other_alpha = calculate(&image_bytes([20, 25, 200, 20])).unwrap();
    assert!(similarity(&a, &other_color) < 85.0);
    assert!(similarity(&a, &other_alpha) < 85.0);
}
#[test]
fn similarity_rejects_non_png_without_creating_a_candidate() {
    assert!(calculate(b"not an image").is_err());
}
