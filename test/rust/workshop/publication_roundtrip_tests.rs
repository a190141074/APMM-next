//! Python 公开静态目录到 Rust 候选资料的真实 fixture 入口；只使用隔离数据区与回环 HTTP。
use super::*;
use std::net::TcpListener;
use std::sync::atomic::{AtomicBool, Ordering};

fn reject_private_key(value: &serde_json::Value) {
    match value {
        serde_json::Value::Object(fields) => {
            assert!(
                !fields
                    .keys()
                    .any(|key| key.eq_ignore_ascii_case("privateKey")
                        || key.eq_ignore_ascii_case("private_key")),
                "公开 fixture 禁止携带私钥"
            );
            for value in fields.values() {
                reject_private_key(value);
            }
        }
        serde_json::Value::Array(items) => {
            for item in items {
                reject_private_key(item);
            }
        }
        _ => {}
    }
}

struct PublicFixture {
    base: String,
    stopped: Arc<AtomicBool>,
    thread: Option<std::thread::JoinHandle<()>>,
}
impl PublicFixture {
    fn serve(root: PathBuf) -> Self {
        // 公开目录应为平铺静态产物；先完整检查，避免启动后才发现意外私钥或链接。
        for entry in fs::read_dir(&root).unwrap() {
            let entry = entry.unwrap();
            assert!(
                entry.file_type().unwrap().is_file(),
                "fixture 只能包含普通公开文件"
            );
            let name = entry.file_name().to_string_lossy().to_string();
            assert!(catalog::safe_name(&name), "fixture 文件名无效");
            assert!(
                !name.to_ascii_lowercase().contains("private"),
                "fixture 禁止私钥文件"
            );
            if name.ends_with(".json") {
                let json: serde_json::Value =
                    serde_json::from_slice(&fs::read(entry.path()).unwrap()).unwrap();
                reject_private_key(&json);
                if let Some(payload) = json["payload"].as_str() {
                    let bytes = base64::engine::general_purpose::STANDARD
                        .decode(payload)
                        .unwrap();
                    reject_private_key(&serde_json::from_slice(&bytes).unwrap());
                }
            }
        }
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        let base = format!("http://{}", listener.local_addr().unwrap());
        let stopped = Arc::new(AtomicBool::new(false));
        let stop = Arc::clone(&stopped);
        let thread = std::thread::spawn(move || {
            while !stop.load(Ordering::Relaxed) {
                let (mut stream, _) = match listener.accept() {
                    Ok(connection) => connection,
                    Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                        std::thread::sleep(Duration::from_millis(10));
                        continue;
                    }
                    Err(error) => panic!("fixture HTTP: {error}"),
                };
                stream
                    .set_read_timeout(Some(Duration::from_secs(3)))
                    .unwrap();
                let mut request = [0; 8192];
                let count = stream.read(&mut request).unwrap_or(0);
                let line = String::from_utf8_lossy(&request[..count]);
                let mut fields = line.lines().next().unwrap_or("").split_whitespace();
                let method = fields.next().unwrap_or("");
                let name = fields.next().unwrap_or("").strip_prefix('/').unwrap_or("");
                let bytes = (method == "GET" && catalog::safe_name(name))
                    .then(|| fs::read(root.join(name)).ok())
                    .flatten();
                let status = if bytes.is_some() {
                    "200 OK"
                } else {
                    "404 Not Found"
                };
                let bytes = bytes.unwrap_or_default();
                let header = format!(
                    "HTTP/1.1 {status}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    bytes.len()
                );
                let _ = stream
                    .write_all(header.as_bytes())
                    .and_then(|_| stream.write_all(&bytes));
            }
        });
        Self {
            base,
            stopped,
            thread: Some(thread),
        }
    }
}
impl Drop for PublicFixture {
    fn drop(&mut self) {
        self.stopped.store(true, Ordering::Relaxed);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

#[test]
#[ignore = "需要 Python 公开 fixture、公钥及独立数据目录；见 APMM_PUBLICATION_FIXTURE_DIR"]
fn publication_roundtrip_python_catalog_installs_candidate_info() {
    assert!(
        std::env::var("ASTRAL_DEV_DATA_DIR").is_ok(),
        "必须设置独立数据目录"
    );
    assert!(
        std::env::var("APMM_WORKSHOP_TEST_PUBLIC_KEY").is_ok(),
        "必须单独提供 fixture 的公开验签公钥"
    );
    assert!(cfg!(debug_assertions), "测试公钥仅允许调试构建");
    let root = PathBuf::from(
        std::env::var("APMM_PUBLICATION_FIXTURE_DIR").expect("缺少 Python 公开目录 fixture"),
    );
    let fixture = PublicFixture::serve(fs::canonicalize(root).unwrap());
    let mut works = catalog::catalog(&fixture.base).expect("必须通过生产目录验签与字段校验");
    assert_eq!(works.len(), 1, "fixture 必须只包含本次完整资料作品");
    let work = works.pop().unwrap();
    assert!(!work.readme.is_empty() && !work.parts.is_empty());
    assert!(!work.cover.is_empty() && !work.previews.is_empty() && !work.images.is_empty());
    assert!(work.files.iter().any(|file| !file.part_id.is_empty()));
    let publication = publication::prepare(&fixture.base, &work).unwrap();
    assert_eq!(publication, publication::info(&work));
    let bytes =
        catalog::read_http(&format!("{}/{}", fixture.base, work.archive), MAX_ARCHIVE).unwrap();
    assert_eq!(bytes.len() as u64, work.bytes);
    assert!(sha256_bytes(&bytes).eq_ignore_ascii_case(&work.sha256));
    let stage = crate::staging::create("publication-python-fixture").unwrap();
    let archive = stage.join("download.zip");
    fs::write(&archive, bytes).unwrap();
    let paths = archive::unpack_checked(&work, &archive, &stage.join("payload")).unwrap();
    assert_eq!(
        paths.len(),
        work.files.len(),
        "图片附件不能进入载荷解包清单"
    );
    let (mut installed, _) =
        install::apply_transaction(&work, &paths, &Library::default(), &stage, &[]).unwrap();
    let unique: HashSet<_> = work
        .files
        .iter()
        .map(|file| (file.canonical.clone(), file.sha256.to_ascii_lowercase()))
        .collect();
    let count: usize = installed
        .heroes
        .values()
        .chain(installed.monsters.values())
        .flat_map(|hero| hero.sections.values())
        .flat_map(|section| section.resources.values())
        .map(|resource| resource.files.len())
        .sum();
    assert_eq!(count, unique.len(), "图片附件不能成为库载荷");
    for file in &work.files {
        let parsed = file.parsed().unwrap();
        let resource = get_resource(
            &mut installed,
            &category_of(&parsed.section_key),
            &parsed.hero_id,
            &parsed.section_key,
            &parsed.canonical,
        );
        let candidate = resource
            .files
            .iter()
            .find(|entry| entry.hash.eq_ignore_ascii_case(&file.sha256))
            .unwrap();
        assert_eq!(
            candidate.info.provenance.publication.as_ref(),
            Some(&publication)
        );
        assert_eq!(candidate.info.provenance.part_id, file.part_id);
        assert_eq!(candidate.info.provenance.author, work.author);
        assert_eq!(candidate.info.provenance.artist, work.artist);
        assert_eq!(candidate.info.provenance.author_urls, work.author_urls);
        assert_eq!(candidate.info.provenance.artist_urls, work.artist_urls);
        assert_eq!(candidate.info.provenance.source_url, work.source_url);
        assert_eq!(candidate.info.provenance.version, work.version);
        assert!(candidate.info.note.is_empty());
    }
    for image in &publication.images {
        crate::publication::read_image(image).unwrap();
    }
    // 父侧包导出阶段可读取已保存的真实 Library 和此期望值，随后运行 author 的 apmod 入口。
    fs::write(
        data_dir().join("publication-roundtrip-expected.json"),
        serde_json::to_vec_pretty(&work).unwrap(),
    )
    .unwrap();
}
