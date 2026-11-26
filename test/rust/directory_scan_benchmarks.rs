//! 真实目录收集基准；由 directory_observation 以测试子模块接入。
use super::*;
use crate::management_tests::{fixture, png};
use sha2::{Digest, Sha256};
use std::io::Write;
use std::time::Instant;

fn benchmark_digest(observation: &Observation, root: &Path) -> String {
    // 仅比较相对路径和内容结果，不把时间戳、文件标识或统计字段混入摘要。
    let rows: BTreeMap<_, _> = observation
        .root(root)
        .unwrap()
        .files
        .iter()
        .map(|(path, result)| {
            let path = path
                .strip_prefix(root)
                .unwrap()
                .to_string_lossy()
                .replace('\\', "/");
            let value = match result {
                Ok(value) => serde_json::json!({
                    "hash": value.hash,
                    "png": value.png,
                    "error": null,
                }),
                Err(error) => serde_json::json!({
                    "hash": null,
                    "png": null,
                    "error": error.replace(root.to_string_lossy().as_ref(), "."),
                }),
            };
            (path, value)
        })
        .collect();
    format!("{:x}", Sha256::digest(serde_json::to_vec(&rows).unwrap()))
}

#[test]
#[ignore]
fn directory_scan_benchmark() {
    const DIRECTORIES: usize = 128;
    const PNG_PER_DIRECTORY: usize = 8;
    const OTHER_PER_DIRECTORY: usize = 8;
    const SAMPLES: usize = 9;

    // 必须显式指定隔离位置，避免基准落入默认临时目录或已有用户资料。
    let work_dir = PathBuf::from(std::env::var_os("APMM_WORK_DIR").expect("缺少 APMM_WORK_DIR"));
    let report_dir =
        PathBuf::from(std::env::var_os("APMM_REPORT_DIR").expect("缺少 APMM_REPORT_DIR"));
    assert!(work_dir.is_absolute(), "APMM_WORK_DIR 必须是绝对路径");
    assert!(report_dir.is_absolute(), "APMM_REPORT_DIR 必须是绝对路径");
    let label = std::env::var("APMM_BENCH_LABEL").unwrap_or_else(|_| "local".into());
    assert!(
        !label.is_empty()
            && label.len() <= 96
            && label
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_'),
        "APMM_BENCH_LABEL 仅接受不超过 96 字节的字母、数字、横线和下划线"
    );

    let (fixture_root, _, root, _) = fixture();
    assert!(fixture_root
        .canonicalize()
        .unwrap()
        .starts_with(work_dir.canonicalize().unwrap()));
    let roots = vec![root.clone()];
    let mut folders = Vec::with_capacity(DIRECTORIES);
    let mut fixture_files = BTreeMap::new();
    for directory in 0..DIRECTORIES {
        let folder = root.join(format!("dir-{directory:03}"));
        fs::create_dir(&folder).unwrap();
        for index in 0..PNG_PER_DIRECTORY {
            let path = folder.join(format!("image-{index:02}.png"));
            png(&path, ((directory * PNG_PER_DIRECTORY + index) % 251) as u8);
            fixture_files.insert(
                format!("dir-{directory:03}/image-{index:02}.png"),
                serde_json::json!({"hash": sha256_file(&path).unwrap(), "png": true}),
            );
        }
        for index in 0..OTHER_PER_DIRECTORY {
            let path = folder.join(format!("other-{index:02}.txt"));
            fs::write(&path, format!("目录 {directory}，非图片 {index}\n")).unwrap();
            fixture_files.insert(
                format!("dir-{directory:03}/other-{index:02}.txt"),
                serde_json::json!({"hash": sha256_file(&path).unwrap(), "png": false}),
            );
        }
        folders.push(folder);
    }
    let fixture_digest = format!(
        "{:x}",
        Sha256::digest(serde_json::to_vec(&fixture_files).unwrap())
    );

    // 强制收集同时建立内容期望和暖缓存；四组均从同一状态开始。
    let mut warm_cache = VerificationCache::default();
    let expected = Observation::collect(
        &roots,
        &mut warm_cache,
        None,
        &[],
        true,
        || Ok(()),
        |_, _| {},
    )
    .unwrap();
    assert_eq!(
        expected.root(&root).unwrap().files.len(),
        DIRECTORIES * PNG_PER_DIRECTORY
    );
    assert!(expected
        .root(&root)
        .unwrap()
        .files
        .values()
        .all(|value| value.as_ref().is_ok_and(|value| value.png)));
    let expected_digest = benchmark_digest(&expected, &root);
    let no_dirty = Vec::new();
    let single_dirty = vec![folders[0].join("image-00.png")];
    let mut overlapping_dirty = vec![root.clone()];
    for folder in &folders {
        overlapping_dirty.push(folder.clone());
        overlapping_dirty.push(folder.join("image-00.png"));
    }
    overlapping_dirty.sort();
    overlapping_dirty.dedup();
    assert_eq!(overlapping_dirty.len(), 1 + DIRECTORIES * 2);
    let cases = [
        ("warm_startup", None, &no_dirty, false),
        ("single_dirty", Some(&expected), &single_dirty, false),
        (
            "overlapping_dirty",
            Some(&expected),
            &overlapping_dirty,
            false,
        ),
        ("force_with_prior", Some(&expected), &no_dirty, true),
    ];
    let mut reports = Vec::new();
    for (name, prior, dirty, force) in cases {
        let mut elapsed_ns = Vec::with_capacity(SAMPLES);
        let mut counts = Vec::with_capacity(SAMPLES);
        // 第一次只预热；克隆、摘要和报告整理均不计入 collect 耗时。
        for sample in 0..=SAMPLES {
            let mut cache = warm_cache.clone();
            let prior = prior.cloned();
            let started = Instant::now();
            let result = Observation::collect(
                &roots,
                &mut cache,
                prior.as_ref(),
                dirty,
                force,
                || Ok(()),
                |_, _| {},
            );
            let elapsed = started.elapsed().as_nanos();
            let observation = result.unwrap();
            let (checked, reused, reads) = match name {
                "warm_startup" => (
                    DIRECTORIES * PNG_PER_DIRECTORY,
                    DIRECTORIES * PNG_PER_DIRECTORY,
                    0,
                ),
                "single_dirty" => (1, 0, 1),
                _ => (
                    DIRECTORIES * PNG_PER_DIRECTORY,
                    0,
                    DIRECTORIES * PNG_PER_DIRECTORY,
                ),
            };
            assert_eq!(
                (
                    observation.stats.checked,
                    observation.stats.reused,
                    observation.stats.content_reads,
                    observation.stats.decoded,
                ),
                (checked, reused, reads, reads)
            );
            assert_eq!(
                benchmark_digest(&observation, &root),
                expected_digest,
                "{name} 第 {sample} 次收集与强制期望不一致"
            );
            if sample != 0 {
                elapsed_ns.push(elapsed);
                counts.push(serde_json::json!({
                    "content_reads": observation.stats.content_reads,
                    "decoded": observation.stats.decoded,
                    "reused": observation.stats.reused,
                    "checked": observation.stats.checked,
                }));
            }
        }
        reports.push(serde_json::json!({
            "case": name,
            "elapsedNs": elapsed_ns,
            "counts": counts,
            "digest": expected_digest,
            "dirtyPaths": dirty.len(),
            "force": force,
            "hasPrior": prior.is_some(),
        }));
    }

    let report = serde_json::json!({
        "label": label,
        "warmups": 1,
        "samples": SAMPLES,
        "fixture": {
            "directories": DIRECTORIES,
            "pngPerDirectory": PNG_PER_DIRECTORY,
            "otherPerDirectory": OTHER_PER_DIRECTORY,
            "pngFiles": DIRECTORIES * PNG_PER_DIRECTORY,
            "otherFiles": DIRECTORIES * OTHER_PER_DIRECTORY,
            "pngWidth": 2,
            "pngHeight": 2,
            "digest": fixture_digest,
            "observationDigest": expected_digest,
        },
        "cases": reports,
    });
    fs::create_dir_all(&report_dir).unwrap();
    let report_path = report_dir.join(format!(
        "directory-scan-{label}-{}.json",
        uuid::Uuid::new_v4()
    ));
    // 独占创建报告，清理只交给暂存模块处理本次新建的 fixture。
    let mut output = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&report_path)
        .unwrap();
    serde_json::to_writer_pretty(&mut output, &report).unwrap();
    output.write_all(b"\n").unwrap();
    output.flush().unwrap();
    drop(output);
    println!("目录扫描基准报告：{}", report_path.display());
    staging::remove(&fixture_root).unwrap();
}
