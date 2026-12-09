//! 手动扫描只读取同槽多候选，串行解码并在逐文件边界接收取消。
//! Modified by OpenAI - 2026-12-09
use super::*;
use std::collections::BTreeMap;
use std::io::Read;
use store::{FingerprintCache, ScanRecord, Scanned, SlotScores};

const MAX_IMAGE_BYTES: u64 = 128 * 1024 * 1024;
const MAX_SLOT_ITEMS: usize = 256;

fn read_candidate(
    vault: &Path,
    file: &FileEntry,
    cache: &mut FingerprintCache,
) -> Result<
    (
        fingerprint::Fingerprint,
        crate::file_verification::Stamp,
        PathBuf,
        bool,
    ),
    String,
> {
    let path = store::candidate_path(vault, file)?;
    let before = crate::file_verification::Stamp::read(&path)?;
    if before.len > MAX_IMAGE_BYTES {
        return Err("图片超过单项查重读取预算".into());
    }
    let mut bytes = Vec::new();
    fs::File::open(&path)
        .map_err(|error| error.to_string())?
        .take(MAX_IMAGE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    if bytes.len() as u64 > MAX_IMAGE_BYTES {
        return Err("图片仍在增长，已跳过".into());
    }
    let hash = format!("{:x}", Sha256::digest(&bytes));
    if hash != file.hash || crate::file_verification::Stamp::read(&path)? != before {
        return Err("文件在扫描前或扫描期间发生变化，请先同步后重试".into());
    }
    let reused = cache.entries.contains_key(&hash);
    let image = match cache.entries.get(&hash) {
        Some(image) => image.clone(),
        None => {
            let image = fingerprint::calculate(&bytes)?;
            cache.entries.insert(hash, image.clone());
            image
        }
    };
    // 解码本身可能耗时；发布指纹之前再次确认来源仍是同一个文件。
    if crate::file_verification::Stamp::read(&path)? != before {
        return Err("解码期间文件发生变化，已跳过".into());
    }
    Ok((image, before, path, reused))
}

pub(super) fn scan_at(
    data: &Path,
    vault: &Path,
    lib: &Library,
    category: Option<&str>,
    cancel: &AtomicBool,
    mut progress: impl FnMut(&str, usize, usize),
) -> Result<ScanRecord, String> {
    let data = data.canonicalize().map_err(|error| error.to_string())?;
    let vault = vault.canonicalize().map_err(|error| error.to_string())?;
    let mut slots: BTreeMap<String, (ResourceSlot, Vec<FileEntry>)> = BTreeMap::new();
    for (slot, file, _) in crate::candidate_management::candidates(lib) {
        if !slot.valid()
            || !is_png_mod_ext(&file.ext)
            || category.is_some_and(|value| value != slot.category)
        {
            continue;
        }
        slots
            .entry(crate::candidate_management::rule_key(&slot))
            .or_insert_with(|| (slot, Vec::new()))
            .1
            .push(file);
    }
    slots.retain(|_, (_, files)| files.len() > 1);
    let total: usize = slots.values().map(|(_, files)| files.len()).sum();
    if total > store::MAX_ITEMS {
        return Err(format!(
            "本次候选共 {total} 项，超过查重预算；请按当前分类分别扫描"
        ));
    }
    let mut record = ScanRecord {
        id: uuid::Uuid::new_v4().to_string(),
        data: data.clone(),
        vault: vault.clone(),
        items: vec![],
        scanned: 0,
        cached: 0,
        skipped: vec![],
        comparisons: vec![],
    };
    let mut cache = FingerprintCache::load(&data);
    progress("fingerprint", 0, total);
    'slots: for (_, (slot, files)) in slots {
        if files.len() > MAX_SLOT_ITEMS {
            record.skipped.push(format!(
                "{}：同槽候选超过 {MAX_SLOT_ITEMS} 项，请先核对候选范围",
                slot.canonical
            ));
            continue;
        }
        for file in files {
            if cancel.load(Ordering::Acquire) {
                break 'slots;
            }
            record.scanned += 1;
            match read_candidate(&vault, &file, &mut cache) {
                Ok((image, stamp, path, reused)) => {
                    record.cached += usize::from(reused);
                    let identity = serde_json::to_vec(&(&slot, &file.hash, &file.rel_path))
                        .map_err(|error| error.to_string())?;
                    let id = format!("{:x}", Sha256::digest(identity));
                    let bytes = stamp.len;
                    record.items.push(Scanned {
                        slot: slot.clone(),
                        stamp,
                        candidate: SimilarityCandidate {
                            id,
                            hash: file.hash.clone(),
                            path: path.to_string_lossy().into_owned(),
                            source_name: file.source_name,
                            width: image.width,
                            height: image.height,
                            bytes,
                            author: file.info.provenance.author,
                            version: file.info.provenance.version,
                            similarity: 100.0,
                            kind: "similar".into(),
                            protected_reasons: vec![],
                        },
                        fingerprint: image,
                    });
                }
                Err(error) => {
                    record.skipped.push(format!(
                        "{} · {}：{error}",
                        slot.canonical, file.source_name
                    ));
                }
            }
            progress("fingerprint", record.scanned, total);
        }
    }
    let mut indices: BTreeMap<String, Vec<usize>> = BTreeMap::new();
    for (index, item) in record.items.iter().enumerate() {
        indices
            .entry(crate::candidate_management::rule_key(&item.slot))
            .or_default()
            .push(index);
    }
    let pair_count: usize = indices
        .values()
        .map(|items| items.len() * items.len().saturating_sub(1) / 2)
        .sum();
    let mut compared = 0;
    progress("compare", compared, pair_count);
    'compare: for (_, indices) in indices {
        if indices.len() < 2 {
            continue;
        }
        let size = indices.len();
        let mut scores = vec![100.0; size * size];
        for left in 0..size {
            for right in left + 1..size {
                if cancel.load(Ordering::Acquire) {
                    break 'compare;
                }
                let score = fingerprint::similarity(
                    &record.items[indices[left]].fingerprint,
                    &record.items[indices[right]].fingerprint,
                ) as f32;
                scores[left * size + right] = score;
                scores[right * size + left] = score;
                compared += 1;
            }
            progress("compare", compared, pair_count);
        }
        record.comparisons.push(SlotScores { indices, scores });
    }
    if let Err(error) = cache.save(&data) {
        write_log("warn", "candidate-similarity.cache", &error, None);
    }
    Ok(record)
}
