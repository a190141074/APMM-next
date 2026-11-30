use super::validate_png_payload;
use image::{ImageBuffer, ImageFormat, Rgba};
use std::io::Cursor;

fn png_bytes(width: u32, height: u32) -> Vec<u8> {
    let image = ImageBuffer::from_pixel(width, height, Rgba([12u8, 34, 56, 255]));
    let mut bytes = Cursor::new(Vec::new());
    image
        .write_to(&mut bytes, ImageFormat::Png)
        .expect("encode fixture PNG");
    bytes.into_inner()
}

#[test]
fn crop_export_accepts_a_valid_png_and_returns_its_dimensions() {
    assert_eq!(validate_png_payload(&png_bytes(12, 18)), Ok((12, 18)));
}

#[test]
fn crop_export_rejects_invalid_bytes_and_oversized_dimensions() {
    assert!(validate_png_payload(b"not a png").is_err());
    assert!(validate_png_payload(&png_bytes(16_385, 1)).is_err());
}
