//! 有界图像指纹只用于相似筛选，不能替代删除前的真实内容核对。
//! Modified by OpenAI - 2026-12-09
use crate::*;
use image::{imageops::FilterType, GenericImageView};

pub(super) const ALGORITHM: u32 = 1;
const SAMPLE_SIDE: u32 = 16;
#[derive(Clone, Debug, Serialize, Deserialize)]
pub(super) struct Fingerprint {
    pub width: u32,
    pub height: u32,
    pub pixels: String,
    pub dhash: u64,
    pub sample: Vec<u8>,
}
pub(super) fn calculate(bytes: &[u8]) -> Result<Fingerprint, String> {
    if !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return Err("相似查重只接受真实 PNG 图片".into());
    }
    let image = image::ImageReader::with_format(Cursor::new(bytes), image::ImageFormat::Png)
        .decode()
        .map_err(|error| format!("PNG 内容损坏：{error}"))?;
    let (width, height) = image.dimensions();
    let mut rgba = image.to_rgba8();
    let mut digest = Sha256::new();
    digest.update(width.to_le_bytes());
    digest.update(height.to_le_bytes());
    digest.update(rgba.as_raw());
    let pixels = format!("{:x}", digest.finalize());
    // 缩小前预乘透明度，避免全透明区域的无效 RGB 干扰可见画面。
    for pixel in rgba.pixels_mut() {
        for channel in 0..3 {
            pixel[channel] = ((pixel[channel] as u16 * pixel[3] as u16 + 127) / 255) as u8;
        }
    }
    let small = image::imageops::resize(&rgba, 9, 8, FilterType::Triangle);
    let luminance = |pixel: &image::Rgba<u8>| {
        299 * pixel[0] as u32 + 587 * pixel[1] as u32 + 114 * pixel[2] as u32
    };
    let mut dhash = 0u64;
    for y in 0..8 {
        for x in 0..8 {
            dhash = (dhash << 1)
                | u64::from(
                    luminance(small.get_pixel(x, y)) > luminance(small.get_pixel(x + 1, y)),
                );
        }
    }
    let sample =
        image::imageops::resize(&rgba, SAMPLE_SIDE, SAMPLE_SIDE, FilterType::Triangle).into_raw();
    Ok(Fingerprint {
        width,
        height,
        pixels,
        dhash,
        sample,
    })
}
pub(super) fn valid(value: &Fingerprint) -> bool {
    value.width > 0
        && value.height > 0
        && value.pixels.len() == 64
        && value.pixels.bytes().all(|byte| byte.is_ascii_hexdigit())
        && value.sample.len() == (SAMPLE_SIDE * SAMPLE_SIDE * 4) as usize
}
/// 分数只用于筛选；结构、颜色、透明度和宽高比任一明显变化都会降低结果。
pub(super) fn similarity(a: &Fingerprint, b: &Fingerprint) -> f64 {
    if !valid(a) || !valid(b) {
        return 0.0;
    }
    if a.pixels == b.pixels {
        return 100.0;
    }
    let structure = 100.0 * (64 - (a.dhash ^ b.dhash).count_ones()) as f64 / 64.0;
    let (mut color, mut alpha) = (0u64, 0u64);
    for (left, right) in a.sample.chunks_exact(4).zip(b.sample.chunks_exact(4)) {
        color += (0..3)
            .map(|index| left[index].abs_diff(right[index]) as u64)
            .sum::<u64>();
        alpha += left[3].abs_diff(right[3]) as u64;
    }
    let count = (SAMPLE_SIDE * SAMPLE_SIDE) as f64;
    let color = 100.0 * (1.0 - color as f64 / (count * 3.0 * 255.0));
    let alpha = 100.0 * (1.0 - alpha as f64 / (count * 255.0));
    let aspect_a = a.width as f64 / a.height as f64;
    let aspect_b = b.width as f64 / b.height as f64;
    let aspect = 100.0 * aspect_a.min(aspect_b) / aspect_a.max(aspect_b);
    structure
        .min(color)
        .min(alpha)
        .min(aspect)
        .clamp(0.0, 100.0)
}
