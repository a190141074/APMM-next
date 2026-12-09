//! 阈值仅筛选既有比较矩阵；每组任意两项都须达标，避免链式相似扩大清理范围。
//! Modified by OpenAI - 2026-12-09
use super::*;
use store::{ScanRecord, Scanned};

pub(super) fn threshold(value: f64) -> Result<(), String> {
    if !value.is_finite() || !(85.0..=100.0).contains(&value) {
        return Err("相似度阈值须在 85% 到 100% 之间".into());
    }
    Ok(())
}
pub(super) fn protection(lib: &Library, vault: &Path, item: &Scanned) -> Vec<String> {
    let mut reasons = Vec::new();
    let Some(entry) = item.slot.entry(lib) else {
        return vec!["候选槽位已不存在".into()];
    };
    let matching = entry
        .files
        .iter()
        .filter(|file| file.hash == item.candidate.hash)
        .collect::<Vec<_>>();
    if matching.len() != 1 {
        reasons.push("候选已变化或存在重复摘要".into());
    } else if store::candidate_path(vault, matching[0]).ok().as_deref()
        != Some(Path::new(&item.candidate.path))
    {
        reasons.push("候选路径已变化".into());
    }
    if entry.disabled {
        reasons.push("该部位已禁用".into());
    }
    if entry.active_hash.as_deref() == Some(item.candidate.hash.as_str()) {
        reasons.push("当前应用".into());
    }
    for preset in &lib.settings.presets {
        if preset
            .items
            .iter()
            .any(|saved| saved.slot() == item.slot && saved.hash == item.candidate.hash)
        {
            reasons.push(format!("预设引用：{}", preset.name));
        }
    }
    if crate::file_verification::Stamp::read(Path::new(&item.candidate.path))
        .ok()
        .as_ref()
        != Some(&item.stamp)
    {
        reasons.push("扫描后文件已变化，请重新扫描".into());
    }
    reasons
}

pub(super) fn groups(
    record: &ScanRecord,
    lib: &Library,
    threshold: f64,
) -> Result<Vec<SimilarityGroup>, String> {
    project(record, lib, threshold, None)
}

pub(super) fn slot_groups(
    record: &ScanRecord,
    lib: &Library,
    threshold: f64,
    slot: &ResourceSlot,
) -> Result<Vec<SimilarityGroup>, String> {
    project(record, lib, threshold, Some(slot))
}

fn project(
    record: &ScanRecord,
    lib: &Library,
    threshold: f64,
    only_slot: Option<&ResourceSlot>,
) -> Result<Vec<SimilarityGroup>, String> {
    self::threshold(threshold)?;
    let mut result = Vec::new();
    for matrix in &record.comparisons {
        if only_slot.is_some_and(|slot| record.items[matrix.indices[0]].slot != *slot) {
            continue;
        }
        let size = matrix.indices.len();
        let mut used: Vec<bool> = matrix
            .indices
            .iter()
            .map(|index| {
                let item = &record.items[*index];
                !item.slot.entry(lib).is_some_and(|entry| {
                    entry
                        .files
                        .iter()
                        .any(|file| file.hash == item.candidate.hash)
                })
            })
            .collect();
        for anchor in 0..size {
            if used[anchor] {
                continue;
            }
            let mut members = vec![anchor];
            for next in anchor + 1..size {
                if !used[next]
                    && members
                        .iter()
                        .all(|index| matrix.scores[*index * size + next] as f64 >= threshold)
                {
                    members.push(next);
                }
            }
            if members.len() < 2 {
                continue;
            }
            let first = &record.items[matrix.indices[anchor]];
            let mut similarity = 100.0f64;
            let mut candidates = Vec::new();
            for &index in &members {
                used[index] = true;
                let source = &record.items[matrix.indices[index]];
                let mut candidate = source.candidate.clone();
                candidate.similarity =
                    (matrix.scores[anchor * size + index] as f64 * 100.0).round() / 100.0;
                let peers = members
                    .iter()
                    .filter(|peer| **peer != index)
                    .map(|peer| &record.items[matrix.indices[*peer]])
                    .collect::<Vec<_>>();
                candidate.kind = if peers
                    .iter()
                    .any(|peer| peer.candidate.hash == source.candidate.hash)
                {
                    "exact"
                } else if peers
                    .iter()
                    .any(|peer| peer.fingerprint.pixels == source.fingerprint.pixels)
                {
                    "pixels"
                } else {
                    "similar"
                }
                .into();
                for &other in &members {
                    similarity = similarity.min(matrix.scores[index * size + other] as f64);
                }
                candidates.push(candidate);
            }
            let id = format!(
                "{:x}",
                Sha256::digest(
                    serde_json::to_vec(&candidates.iter().map(|item| &item.id).collect::<Vec<_>>())
                        .map_err(|error| error.to_string())?
                )
            );
            result.push(SimilarityGroup {
                id,
                slot: first.slot.clone(),
                similarity: (similarity * 100.0).round() / 100.0,
                candidates,
            });
        }
    }
    Ok(result)
}

pub(super) fn page(
    record: &ScanRecord,
    lib: &Library,
    threshold: f64,
    offset: usize,
    limit: usize,
) -> Result<SimilarityPage, String> {
    if limit == 0 || limit > 100 {
        return Err("分页大小须在 1 到 100 之间".into());
    }
    let groups = groups(record, lib, threshold)?;
    let total_groups = groups.len();
    let mut groups = groups
        .into_iter()
        .skip(offset)
        .take(limit)
        .collect::<Vec<_>>();
    let saved: HashMap<_, _> = record
        .items
        .iter()
        .map(|item| (item.candidate.id.as_str(), item))
        .collect();
    // 总组数只使用内存矩阵；仅当前页读取文件标识与最新引用状态。
    for group in &mut groups {
        for candidate in &mut group.candidates {
            if let Some(item) = saved.get(candidate.id.as_str()) {
                candidate.protected_reasons = protection(lib, &record.vault, item);
            }
        }
    }
    Ok(SimilarityPage {
        scan_id: record.id.clone(),
        total_groups,
        groups,
        scanned: record.scanned,
        cached: record.cached,
        skipped: record.skipped.clone(),
    })
}
