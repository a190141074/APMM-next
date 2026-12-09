//! 目录观察优化的语义回归；作为 directory_observation 的测试子模块访问私有结构。
use super::*;
use crate::management_tests::{fixture, png};
use std::cell::Cell;

#[test]
fn hot_observation_validates_only_notified_files_and_ancestors() {
    let (root, game, vault, _) = fixture();
    let target = game.join("cursor_up.png");
    let unrelated = vault.join("cursor_down.png");
    png(&target, 70);
    png(&unrelated, 71);
    let roots = vec![vault.clone(), game.clone()];
    let mut cache = VerificationCache::default();
    let prior = observe(&roots, &mut cache, None, &[], false);
    png(&target, 72);
    let changed = observe(&roots, &mut cache, Some(&prior), &[target], false);
    // 未涉及的根仍由监听代数保护，不在单文件提交锁内重新打开全部文件。
    png(&unrelated, 73);
    assert!(changed.stable());
    staging::remove(root).unwrap();
}

#[test]
fn identical_verification_cache_save_preserves_file_identity() {
    let (root, _, _, _) = fixture();
    let target = root.join("cache.json");
    let cache = VerificationCache::default();
    cache.save(&target).unwrap();
    let first = Stamp::read(&target).unwrap();
    cache.save(&target).unwrap();
    assert_eq!(Stamp::read(&target).unwrap(), first);
    staging::remove(root).unwrap();
}

#[test]
fn observation_without_incremental_scope_preserves_full_validation_contract() {
    let (root, game, vault, _) = fixture();
    let target = game.join("cursor_up.png");
    png(&target, 74);
    let observed = observe(
        &[game.clone(), vault],
        &mut VerificationCache::default(),
        None,
        &[],
        false,
    );
    // 预设保存会摘出游戏根单独复核，不能因没有增量范围而跳过读前检查。
    let selected = Observation {
        roots: BTreeMap::from([(game.clone(), observed.root(&game).unwrap().clone())]),
        ..Default::default()
    };
    assert!(selected.stable());
    png(&target, 75);
    assert!(!selected.stable());
    staging::remove(root).unwrap();
}

fn observe(
    roots: &[PathBuf],
    cache: &mut VerificationCache,
    prior: Option<&Observation>,
    dirty: &[PathBuf],
    force: bool,
) -> Observation {
    Observation::collect(roots, cache, prior, dirty, force, || Ok(()), |_, _| {}).unwrap()
}

fn assert_same_observation(actual: &Observation, expected: &Observation) {
    assert_eq!(
        actual.roots.keys().collect::<Vec<_>>(),
        expected.roots.keys().collect::<Vec<_>>()
    );
    for (root, expected) in &expected.roots {
        let actual = actual.root(root).unwrap();
        assert_eq!(actual.directories, expected.directories);
        assert_eq!(
            actual.files.keys().collect::<Vec<_>>(),
            expected.files.keys().collect::<Vec<_>>()
        );
        for (path, expected) in &expected.files {
            assert_eq!(
                actual.files[path]
                    .as_ref()
                    .map(|value| (&value.stamp, &value.hash, value.png)),
                expected
                    .as_ref()
                    .map(|value| (&value.stamp, &value.hash, value.png)),
                "观察结果不同：{}",
                path.display()
            );
        }
    }
}

fn assert_scan_metrics(observation: &Observation, scopes: usize, entries: usize) {
    let metrics: &ObservationMetrics = &observation.metrics;
    assert_eq!((metrics.scopes, metrics.entries), (scopes, entries));
    // 计时仅核对结构和类型，允许零值，不依赖机器速度或时钟精度。
    let _: [u128; 4] = [
        metrics.collect_ns,
        metrics.enumerate_ns,
        metrics.prepare_ns,
        metrics.verify_ns,
    ];
}

#[test]
fn parent_descendant_and_duplicate_notifications_scan_once_with_complete_results() {
    let (root, game, vault, _) = fixture();
    let parent = vault.join("changed");
    let child = parent.join("nested");
    fs::create_dir_all(&child).unwrap();
    let unknown = parent.join("third-party-art.png");
    let disabled = child.join("custom-art.PNG.DISABLED");
    let invalid = parent.join("broken.png");
    png(&unknown, 11);
    png(&disabled, 12);
    fs::write(&invalid, b"broken png").unwrap();
    fs::write(parent.join("notes.txt"), b"not an image").unwrap();
    png(&vault.join("unrelated.png"), 13);
    png(&game.join("game-only.png"), 14);
    let roots = vec![vault.clone(), game.clone()];
    let mut cache = VerificationCache::default();
    let prior = observe(&roots, &mut cache, None, &[], false);
    png(&unknown, 21);
    png(&disabled, 22);
    let dirty = vec![
        disabled.clone(),
        child.clone(),
        parent.clone(),
        child.clone(),
        unknown.clone(),
        parent.clone(),
    ];
    let merged = observe(&roots, &mut cache.clone(), Some(&prior), &dirty, false);
    let single = observe(&roots, &mut cache.clone(), Some(&prior), &[parent], false);
    let reversed = dirty.iter().rev().cloned().collect::<Vec<_>>();
    let reversed = observe(&roots, &mut cache.clone(), Some(&prior), &reversed, false);
    let full = observe(&roots, &mut cache, Some(&prior), &[], true);
    for observation in [&merged, &single, &reversed] {
        // 父目录四项（含子目录及非图片），子目录一项；重复通知不能重复枚举。
        assert_scan_metrics(observation, 1, 5);
        assert_eq!(observation.stats.checked, 3);
        assert_eq!(observation.stats.content_reads, 3);
        assert_same_observation(observation, &full);
        assert!(observation.stable());
    }
    assert_eq!(merged.root(&vault).unwrap().files.len(), 4);
    assert_eq!(merged.root(&game).unwrap().files.len(), 1);
    let files = &merged.root(&vault).unwrap().files;
    assert!(files[&unknown].is_ok());
    assert!(files[&disabled].is_ok());
    assert!(files[&invalid].is_err());
    assert_ne!(
        files[&unknown].as_ref().unwrap().hash,
        prior.root(&vault).unwrap().files[&unknown]
            .as_ref()
            .unwrap()
            .hash
    );
    staging::remove(root).unwrap();
}

#[test]
fn similar_prefix_siblings_remain_separate_dirty_scopes() {
    let (root, _, vault, _) = fixture();
    let left = vault.join("pack");
    let right = vault.join("pack-extra");
    fs::create_dir(&left).unwrap();
    fs::create_dir(&right).unwrap();
    let left_image = left.join("left.png");
    let right_image = right.join("right.png");
    png(&left_image, 31);
    png(&right_image, 32);
    let roots = vec![vault.clone()];
    let mut cache = VerificationCache::default();
    let prior = observe(&roots, &mut cache, None, &[], false);
    png(&left_image, 33);
    png(&right_image, 34);
    let changed = observe(
        &roots,
        &mut cache.clone(),
        Some(&prior),
        &[right, left],
        false,
    );
    let full = observe(&roots, &mut cache, Some(&prior), &[], true);
    assert_scan_metrics(&changed, 2, 2);
    assert_eq!(changed.stats.content_reads, 2);
    assert_same_observation(&changed, &full);
    for image in [&left_image, &right_image] {
        assert_ne!(
            changed.root(&vault).unwrap().files[image]
                .as_ref()
                .unwrap()
                .hash,
            prior.root(&vault).unwrap().files[image]
                .as_ref()
                .unwrap()
                .hash
        );
    }
    staging::remove(root).unwrap();
}

#[test]
fn deleted_and_renamed_file_scopes_preserve_unrelated_files_and_roots() {
    let (root, game, vault, _) = fixture();
    let deleted = vault.join("deleted.png");
    let source = vault.join("before.png");
    let renamed = vault.join("after.PNG.DISABLED");
    let unrelated = vault.join("untouched.png");
    let note = vault.join("notes.txt");
    png(&deleted, 41);
    png(&source, 42);
    png(&unrelated, 43);
    png(&game.join("game-only.png"), 44);
    fs::write(&note, b"keep non-image contents").unwrap();
    let roots = vec![vault.clone(), game.clone()];
    let mut cache = VerificationCache::default();
    let prior = observe(&roots, &mut cache, None, &[], false);
    fs::remove_file(&deleted).unwrap();
    fs::rename(&source, &renamed).unwrap();
    let changed = observe(
        &roots,
        &mut cache.clone(),
        Some(&prior),
        &[
            source.clone(),
            renamed.clone(),
            deleted.clone(),
            renamed.clone(),
        ],
        false,
    );
    let full = observe(&roots, &mut cache, Some(&prior), &[], true);
    assert_scan_metrics(&changed, 3, 0);
    assert_eq!(changed.stats.checked, 1);
    assert_eq!(changed.stats.content_reads, 1);
    assert_same_observation(&changed, &full);
    let files = &changed.root(&vault).unwrap().files;
    assert_eq!(files.len(), 2);
    assert!(!files.contains_key(&deleted));
    assert!(!files.contains_key(&source));
    assert_eq!(
        files[&renamed].as_ref().unwrap().hash,
        prior.root(&vault).unwrap().files[&source]
            .as_ref()
            .unwrap()
            .hash
    );
    assert_eq!(
        files[&unrelated].as_ref().unwrap().hash,
        prior.root(&vault).unwrap().files[&unrelated]
            .as_ref()
            .unwrap()
            .hash
    );
    assert_eq!(changed.root(&game).unwrap().files.len(), 1);
    assert!(!files.contains_key(&note));
    assert_eq!(fs::read(&note).unwrap(), b"keep non-image contents");
    staging::remove(root).unwrap();
}

#[test]
fn flat_non_image_enumeration_reaches_cancellation_checkpoints() {
    let (root, _, vault, _) = fixture();
    let roots = vec![vault.clone()];
    let mut cache = VerificationCache::default();
    let prior = observe(&roots, &mut cache, None, &[], false);
    // 只有一个目录，没有 PNG 验证和子目录遍历可掩盖枚举循环缺少取消检查。
    for index in 0..2048 {
        fs::write(vault.join(format!("entry-{index:04}.txt")), b"entry").unwrap();
    }
    let calls = Cell::new(0);
    let result = Observation::collect(
        &roots,
        &mut cache,
        Some(&prior),
        &[vault.clone()],
        false,
        || {
            calls.set(calls.get() + 1);
            if calls.get() == 8 {
                Err("cancel-non-image-enumeration".into())
            } else {
                Ok(())
            }
        },
        |_, _| panic!("非图片目录不应进入图像验证进度"),
    );
    staging::remove(root).unwrap();
    assert!(matches!(result, Err(error) if error == "cancel-non-image-enumeration"));
    assert_eq!(calls.get(), 8);
    assert!(prior.root(&vault).unwrap().files.is_empty());
    assert!(cache.entries.is_empty());
}

#[test]
fn force_with_prior_and_no_dirty_paths_rereads_even_identical_metadata() {
    let (root, _, vault, _) = fixture();
    let corrupt = vault.join("changed.png");
    let unchanged = vault.join("unchanged.PNG.DISABLED");
    png(&corrupt, 51);
    png(&unchanged, 52);
    let roots = vec![vault.clone()];
    let mut cache = VerificationCache::default();
    let prior = observe(&roots, &mut cache, None, &[], false);
    let metadata = fs::metadata(&corrupt).unwrap();
    // 精确保持长度、修改时间和文件身份，强制检查不能以缓存命中替代重读。
    fs::write(&corrupt, vec![0; metadata.len() as usize]).unwrap();
    fs::File::options()
        .write(true)
        .open(&corrupt)
        .unwrap()
        .set_times(fs::FileTimes::new().set_modified(metadata.modified().unwrap()))
        .unwrap();
    assert_eq!(
        Stamp::read(&corrupt).unwrap(),
        prior.root(&vault).unwrap().files[&corrupt]
            .as_ref()
            .unwrap()
            .stamp
    );
    let forced = observe(&roots, &mut cache, Some(&prior), &[], true);
    assert_scan_metrics(&forced, 1, 2);
    assert_eq!(forced.stats.checked, 2);
    assert_eq!(forced.stats.content_reads, 2);
    assert_eq!(forced.stats.decoded, 1);
    assert_eq!(forced.stats.reused, 0);
    assert!(forced.root(&vault).unwrap().files[&corrupt].is_err());
    assert!(forced.root(&vault).unwrap().files[&unchanged].is_ok());
    assert!(!cache.entries.contains_key(&corrupt));
    let fresh = observe(&roots, &mut VerificationCache::default(), None, &[], true);
    assert_same_observation(&forced, &fresh);
    staging::remove(root).unwrap();
}

// Windows 创建目录链接可能需要额外权限；此处明确只在 Unix 动态覆盖，不吞掉失败断言。
#[cfg(unix)]
#[test]
fn missing_root_or_root_replaced_by_directory_symlink_is_an_error() {
    let (root, game, vault, _) = fixture();
    png(&vault.join("original.png"), 61);
    png(&game.join("unrelated.png"), 62);
    let roots = vec![vault.clone(), game];
    let mut cache = VerificationCache::default();
    let prior = observe(&roots, &mut cache, None, &[], false);
    let moved = root.join("moved-vault");
    fs::rename(&vault, &moved).unwrap();
    let mut results = vec![(
        "missing-root",
        Observation::collect(
            &roots,
            &mut cache.clone(),
            Some(&prior),
            &[],
            false,
            || Ok(()),
            |_, _| {},
        ),
    )];
    std::os::unix::fs::symlink(&moved, &vault).expect("Unix 测试必须成功建立目录链接");
    for (label, force, notified) in [
        ("prior-without-dirty", false, false),
        ("prior-with-dirty-root", false, true),
        ("forced-with-prior", true, false),
    ] {
        let dirty = if notified {
            vec![vault.clone()]
        } else {
            vec![]
        };
        results.push((
            label,
            Observation::collect(
                &roots,
                &mut cache.clone(),
                Some(&prior),
                &dirty,
                force,
                || Ok(()),
                |_, _| {},
            ),
        ));
    }
    results.push((
        "without-prior",
        Observation::collect(&roots, &mut cache, None, &[], false, || Ok(()), |_, _| {}),
    ));
    // 暂存清理拒绝含链接的树；先移除测试建立的链接，再检查所有返回值。
    fs::remove_file(&vault).unwrap();
    staging::remove(root).unwrap();
    for (label, result) in results {
        assert!(
            result.is_err(),
            "{label} 必须失败，不能返回空观察或沿用旧结果"
        );
    }
}

#[test]
fn nested_roots_keep_their_dirty_scope_when_outer_scope_is_also_dirty() {
    let (root, _, vault, _) = fixture();
    let nested = vault.join("nested-root");
    fs::create_dir(&nested).unwrap();
    let image = nested.join("changed.png");
    png(&image, 31);
    let roots = vec![vault.clone(), nested.clone()];
    let mut cache = VerificationCache::default();
    let prior = observe(&roots, &mut cache, None, &[], false);
    png(&image, 32);
    let actual = observe(
        &roots,
        &mut cache.clone(),
        Some(&prior),
        &[root.clone(), vault.clone(), nested.clone(), image.clone()],
        false,
    );
    let full = observe(&roots, &mut cache, Some(&prior), &[], true);
    assert_same_observation(&actual, &full);
    assert_eq!(actual.metrics.scopes, 2);
    assert_ne!(
        actual.root(&nested).unwrap().files[&image]
            .as_ref()
            .unwrap()
            .hash,
        prior.root(&nested).unwrap().files[&image]
            .as_ref()
            .unwrap()
            .hash,
    );
    staging::remove(root).unwrap();
}
