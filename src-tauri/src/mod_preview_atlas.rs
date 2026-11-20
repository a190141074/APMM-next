//! 用途：按官方 UV 和裁切描述派生图集覆盖图片。
use image::{imageops, DynamicImage, ImageFormat, RgbaImage};
use serde_json::Value;
use std::io::Cursor;

/// 功能：为独立纹理复用固定字节，或恢复图集中对应精灵。入参：资源描述、PNG 和实际尺寸。返回：PNG 与派生尺寸。异常：裁切、预算或编码无效。
pub(crate) fn derive(
    resource: &Value,
    bytes: &[u8],
    width: u32,
    height: u32,
) -> Result<(Vec<u8>, u32, u32), String> {
    if resource["atlas_resource"].as_str().is_none() {
        return Ok((bytes.to_vec(), width, height));
    }
    let uv = resource["uv"]
        .as_array()
        .filter(|v| v.len() == 4)
        .ok_or("图集 UV 缺失")?;
    let values: Vec<f64> = uv
        .iter()
        .map(|v| v.as_f64().ok_or("图集 UV 无效"))
        .collect::<Result<_, _>>()?;
    if values
        .iter()
        .any(|v| !v.is_finite() || *v < 0.0 || *v > 1.0)
    {
        return Err("图集 UV 越界".into());
    }
    let x = (values[0] * width as f64).round() as u32;
    let y = (values[1] * height as f64).round() as u32;
    let w = (values[2] * width as f64).round() as u32;
    let h = (values[3] * height as f64).round() as u32;
    let ow = resource["width"].as_u64().unwrap_or(0) as u32;
    let oh = resource["height"].as_u64().unwrap_or(0) as u32;
    if w == 0
        || h == 0
        || x.saturating_add(w) > width
        || y.saturating_add(h) > height
        || ow == 0
        || oh == 0
        || ow as u64 * oh as u64 * 4 > 128 * 1024 * 1024
    {
        return Err("图集裁切或原始尺寸无效".into());
    }
    if width as u64 * height as u64 * 4 + w as u64 * h as u64 * 8 + ow as u64 * oh as u64 * 4
        > 128 * 1024 * 1024
    {
        return Err("图集派生超过 128 MiB 缓冲预算".into());
    }
    let atlas = image::load_from_memory_with_format(bytes, ImageFormat::Png)
        .map_err(|e| e.to_string())?
        .to_rgba8();
    let mut region = imageops::crop_imm(&atlas, x, y, w, h).to_image();
    if resource["rotated"].as_bool().unwrap_or(false) {
        region = imageops::rotate90(&region);
    }
    let rect = resource["rect"].as_array().ok_or("图集矩形缺失")?;
    let rw = rect.get(2).and_then(Value::as_u64).unwrap_or(0) as u32;
    let rh = rect.get(3).and_then(Value::as_u64).unwrap_or(0) as u32;
    let (rw, rh) = if resource["rotated"].as_bool().unwrap_or(false) {
        (rh, rw)
    } else {
        (rw, rh)
    };
    let offset = resource["offset"].as_array().ok_or("图集偏移缺失")?;
    let ox = offset.first().and_then(Value::as_u64).unwrap_or(u64::MAX);
    let oy = offset.get(1).and_then(Value::as_u64).unwrap_or(u64::MAX);
    if rw == 0
        || rh == 0
        || ox.saturating_add(rw as u64) > ow as u64
        || oy.saturating_add(rh as u64) > oh as u64
    {
        return Err("图集透明边界无效".into());
    }
    region = imageops::resize(&region, rw, rh, imageops::FilterType::Triangle);
    let mut restored = RgbaImage::new(ow, oh);
    imageops::overlay(&mut restored, &region, ox as i64, oy as i64);
    let mut encoded = Cursor::new(Vec::new());
    DynamicImage::ImageRgba8(restored)
        .write_to(&mut encoded, ImageFormat::Png)
        .map_err(|e| e.to_string())?;
    Ok((encoded.into_inner(), ow, oh))
}
