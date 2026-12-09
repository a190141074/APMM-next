//! 扫描观察与库提交分离；错误保留为观察结果，不能把无法读取误判成删除。
//! 修改日期：2026-12-09。热观察只复核通知范围，完整观察仍保留全部验证。
use crate::file_verification::{Stamp, VerificationCache, VerificationStats, VerifiedFile};
use crate::*;
use std::collections::{BTreeMap, BTreeSet};
use std::time::Instant;

#[derive(Default, Clone)]
pub(crate) struct RootObservation {
    pub files: BTreeMap<PathBuf, Result<VerifiedFile, String>>,
    directories: BTreeMap<PathBuf, SystemTime>,
    game_slots: BTreeMap<String, BTreeSet<PathBuf>>,
}

impl RootObservation {
    /// 索引只覆盖根目录的实际槽位，混合扩展名与禁用后缀仍各保留独立文件。
    pub(crate) fn slot_files(&self, canonical: &str) -> impl Iterator<Item = &PathBuf> {
        self.game_slots.get(canonical).into_iter().flatten()
    }

    fn index_file(&mut self, root: &Path, path: &Path, insert: bool) {
        if path.parent() != Some(root) {
            return;
        }
        let Some((name, _)) = crate::directory_files::image_name(path) else {
            return;
        };
        let Some(parsed) = parse_filename(&name) else {
            return;
        };
        if insert {
            self.game_slots
                .entry(parsed.canonical)
                .or_default()
                .insert(path.to_path_buf());
        } else if let Some(paths) = self.game_slots.get_mut(&parsed.canonical) {
            paths.remove(path);
            if paths.is_empty() {
                self.game_slots.remove(&parsed.canonical);
            }
        }
    }
}

#[derive(Default, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ObservationMetrics {
    pub scopes: usize,
    pub entries: usize,
    pub prepare_ns: u128,
    pub enumerate_ns: u128,
    pub verify_ns: u128,
    pub collect_ns: u128,
    pub compared: usize,
}

#[derive(Default, Clone)]
pub(crate) struct Observation {
    pub roots: BTreeMap<PathBuf, RootObservation>,
    pub stats: VerificationStats,
    pub metrics: ObservationMetrics,
    pub full: bool,
    pub changed: BTreeSet<PathBuf>,
    pub(crate) validation_scopes: BTreeSet<PathBuf>,
}

impl Observation {
    pub fn root(&self, path: &Path) -> Result<&RootObservation, String> {
        self.roots
            .get(path)
            .ok_or_else(|| format!("目录没有完整观察结果：{}", path.display()))
    }

    /// 完整列举只在启动、强制检查或通知失效时进行；普通通知刷新涉及的子树。
    pub fn collect(
        roots: &[PathBuf],
        cache: &mut VerificationCache,
        prior: Option<&Self>,
        dirty: &[PathBuf],
        force: bool,
        checkpoint: impl Fn() -> Result<(), String>,
        progress: impl Fn(usize, usize),
    ) -> Result<Self, String> {
        let started = Instant::now();
        checkpoint()?;
        // 强制重扫会重建全部观察，不复制随后即被丢弃的旧文件表。
        let mut result = if force {
            Self::default()
        } else {
            prior.cloned().unwrap_or_default()
        };
        result.stats = VerificationStats::default();
        result.metrics = ObservationMetrics::default();
        result.full = force || prior.is_none();
        result.changed.clear();
        result.validation_scopes.clear();
        result.roots.retain(|p, _| roots.contains(p));
        let dirty_set: BTreeSet<_> = dirty.iter().cloned().collect();
        let mut pending = Vec::new();
        let mut touched = BTreeSet::new();
        result.metrics.prepare_ns = started.elapsed().as_nanos();
        for root in roots {
            checkpoint()?;
            let enumerating = Instant::now();
            // 根不可读或变为链接时整轮失败，不能提交空观察清除旧候选。
            let meta = fs::symlink_metadata(root)
                .map_err(|e| format!("无法读取目录 {}：{e}", root.display()))?;
            if !meta.is_dir() || meta.file_type().is_symlink() {
                return Err(format!("目录类型发生变化：{}", root.display()));
            }
            fs::read_dir(root).map_err(|e| format!("无法读取目录 {}：{e}", root.display()))?;
            result.metrics.enumerate_ns += enumerating.elapsed().as_nanos();
            let preparing = Instant::now();
            let all = force || prior.is_none() || !result.roots.contains_key(root);
            result.full |= all;
            let scopes = if all {
                vec![root.clone()]
            } else {
                // 各根分别合并，嵌套根不能被外层根的通知遮蔽。
                compact_scopes(
                    &dirty
                        .iter()
                        .filter(|p| p.starts_with(root))
                        .cloned()
                        .collect::<Vec<_>>(),
                )
            };
            let entry = result.roots.entry(root.clone()).or_default();
            result.validation_scopes.extend(scopes.iter().cloned());
            result.metrics.scopes += scopes.len();
            for scope in &scopes {
                // 有序范围只取通知子树，单文件通知不遍历整个观察表。
                for path in scope_keys(&entry.files, scope) {
                    entry.files.remove(&path);
                    entry.index_file(root, &path, false);
                    touched.insert((root.clone(), path));
                }
                for path in scope_keys(&entry.directories, scope) {
                    entry.directories.remove(&path);
                }
            }
            result.metrics.prepare_ns += preparing.elapsed().as_nanos();
            let enumerating = Instant::now();
            for scope in scopes {
                checkpoint()?;
                // 新增或删除会改变父目录时间；提交复核也能发现枚举后才出现的文件。
                for ancestor in scope
                    .ancestors()
                    .skip(1)
                    .take_while(|p| p.starts_with(root))
                {
                    remember_directory(ancestor, &mut entry.directories)?;
                }
                match fs::symlink_metadata(&scope) {
                    Ok(meta) if meta.file_type().is_symlink() => {}
                    Ok(meta) if meta.is_dir() => {
                        let mut folders = vec![scope];
                        while let Some(folder) = folders.pop() {
                            checkpoint()?;
                            remember_directory(&folder, &mut entry.directories)?;
                            for item in fs::read_dir(&folder).map_err(|e| e.to_string())? {
                                let item = item.map_err(|e| e.to_string())?;
                                result.metrics.entries += 1;
                                // 大目录即使没有图片，也需定期响应取消。
                                if result.metrics.entries % 64 == 0 {
                                    checkpoint()?;
                                }
                                let kind = item.file_type().map_err(|e| e.to_string())?;
                                if kind.is_symlink() {
                                    continue;
                                }
                                if kind.is_dir() {
                                    folders.push(item.path());
                                } else if kind.is_file()
                                    && crate::directory_files::image_name(&item.path()).is_some()
                                {
                                    pending.push((root.clone(), item.path()));
                                }
                            }
                        }
                    }
                    Ok(meta)
                        if meta.is_file()
                            && crate::directory_files::image_name(&scope).is_some() =>
                    {
                        pending.push((root.clone(), scope));
                    }
                    Ok(_) => {}
                    Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                    Err(e) => return Err(format!("{}：{e}", scope.display())),
                }
            }
            result.metrics.enumerate_ns += enumerating.elapsed().as_nanos();
        }
        let preparing = Instant::now();
        pending.sort();
        pending.dedup();
        result.metrics.prepare_ns += preparing.elapsed().as_nanos();
        let verifying = Instant::now();
        let total = pending.len();
        for (i, (root, path)) in pending.into_iter().enumerate() {
            checkpoint()?;
            // 内容变化通知必须重读，即使外部工具恢复了时间戳；启动可复用元数据。
            let must_read = force || covered(&path, &dirty_set);
            let value = cache.verify(&path, true, must_read, &mut result.stats);
            touched.insert((root.clone(), path.clone()));
            let entry = result.roots.get_mut(&root).unwrap();
            entry.index_file(&root, &path, true);
            entry.files.insert(path, value);
            if i % 32 == 0 || i + 1 == total {
                progress(i + 1, total);
            }
        }
        result.metrics.verify_ns = verifying.elapsed().as_nanos();
        result.metrics.compared = touched.len();
        for (root, path) in touched {
            let old = prior
                .and_then(|prior| prior.roots.get(&root))
                .and_then(|old| old.files.get(&path));
            let current = result
                .roots
                .get(&root)
                .and_then(|files| files.files.get(&path));
            if old != current {
                result.changed.insert(path);
            }
        }
        result.metrics.collect_ns = started.elapsed().as_nanos();
        Ok(result)
    }

    pub fn stable(&self) -> bool {
        // 手工摘取根的既有调用没有通知范围，仍须遵守完整复核契约。
        let complete = self.full || self.validation_scopes.is_empty();
        self.roots.iter().all(|(root, files)| {
            fs::symlink_metadata(root)
                .is_ok_and(|meta| meta.is_dir() && !meta.file_type().is_symlink())
                && if complete {
                    files
                        .directories
                        .iter()
                        .all(|(path, time)| directory_stable(path, time))
                        && files
                            .files
                            .iter()
                            .all(|(path, value)| file_stable(path, value))
                } else {
                    self.validation_scopes
                        .iter()
                        .filter(|scope| scope.starts_with(root))
                        .all(|scope| {
                            files
                                .directories
                                .range(scope.clone()..)
                                .take_while(|(path, _)| path.starts_with(scope))
                                .all(|(path, time)| directory_stable(path, time))
                                && scope
                                    .ancestors()
                                    .skip(1)
                                    .take_while(|path| path.starts_with(root))
                                    .all(|path| {
                                        files
                                            .directories
                                            .get(path)
                                            .is_some_and(|time| directory_stable(path, time))
                                    })
                                && files
                                    .files
                                    .range(scope.clone()..)
                                    .take_while(|(path, _)| path.starts_with(scope))
                                    .all(|(path, value)| file_stable(path, value))
                        })
                }
                && self
                    .changed
                    .iter()
                    .filter(|p| p.starts_with(root) && !files.files.contains_key(*p))
                    .all(|p| !p.exists())
        })
    }

    pub fn trim_cache(&self, cache: &mut VerificationCache) {
        if !self.full {
            for path in &self.changed {
                if !self
                    .roots
                    .values()
                    .any(|root| root.files.contains_key(path))
                {
                    cache.entries.remove(path);
                }
            }
            return;
        }
        cache
            .entries
            .retain(|p, _| self.roots.values().any(|root| root.files.contains_key(p)));
    }
}

fn scope_keys<V>(values: &BTreeMap<PathBuf, V>, scope: &Path) -> Vec<PathBuf> {
    values
        .range(scope.to_path_buf()..)
        .take_while(|(path, _)| path.starts_with(scope))
        .map(|(path, _)| path.clone())
        .collect()
}

fn directory_stable(path: &Path, expected: &SystemTime) -> bool {
    fs::symlink_metadata(path)
        .ok()
        .filter(|meta| meta.is_dir() && !meta.file_type().is_symlink())
        .and_then(|meta| meta.modified().ok())
        .as_ref()
        == Some(expected)
}

fn file_stable(path: &Path, value: &Result<VerifiedFile, String>) -> bool {
    match value {
        Ok(value) => Stamp::read(path).ok().as_ref() == Some(&value.stamp),
        Err(_) => path.exists(),
    }
}

/// 按路径组件合并范围；相似文件名前缀不代表父子关系。
fn compact_scopes(paths: &[PathBuf]) -> Vec<PathBuf> {
    let mut paths = paths.to_vec();
    paths.sort();
    let mut compact: Vec<PathBuf> = Vec::with_capacity(paths.len());
    for path in paths {
        if !compact
            .last()
            .is_some_and(|parent| path.starts_with(parent))
        {
            compact.push(path);
        }
    }
    compact
}

fn covered(path: &Path, scopes: &BTreeSet<PathBuf>) -> bool {
    match scopes.len() {
        0 => false,
        // 单文件通知和已合并的整根范围最常见，避免逐级查找祖先集合。
        1 => path.starts_with(scopes.first().unwrap()),
        _ => path.ancestors().any(|ancestor| scopes.contains(ancestor)),
    }
}

fn remember_directory(
    path: &Path,
    directories: &mut BTreeMap<PathBuf, SystemTime>,
) -> Result<(), String> {
    let meta = fs::symlink_metadata(path).map_err(|e| format!("{}：{e}", path.display()))?;
    if !meta.is_dir() || meta.file_type().is_symlink() {
        return Err(format!("目录类型发生变化：{}", path.display()));
    }
    directories.insert(
        path.to_path_buf(),
        meta.modified().map_err(|e| e.to_string())?,
    );
    Ok(())
}

pub(crate) fn full(
    vault: &Path,
    game: &Path,
    checkpoint: impl Fn() -> Result<(), String>,
) -> Result<Observation, String> {
    let mut roots = vec![vault.to_path_buf()];
    if game.is_dir() {
        roots.push(game.to_path_buf());
    }
    let mut cache = VerificationCache::default();
    Observation::collect(&roots, &mut cache, None, &[], true, checkpoint, |_, _| {})
}

#[cfg(test)]
#[path = "../../test/rust/directory_observation_tests.rs"]
mod tests;

#[cfg(test)]
#[path = "../../test/rust/directory_scan_benchmarks.rs"]
mod scan_benchmarks;
