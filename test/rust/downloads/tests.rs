use super::*;
use std::net::TcpListener;

#[test]
fn validates_entire_range() {
    assert!(valid_range("bytes 3-9/10", 3, 10));
    for value in [
        "bytes 30-99/100",
        "bytes 3-8/10",
        "bytes 3-9/*",
        "bytes 3-10/10",
    ] {
        assert!(!valid_range(value, 3, 10));
    }
}

fn serve(response: Vec<u8>, requests: usize) -> (String, std::thread::JoinHandle<()>) {
    let server = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", server.local_addr().unwrap());
    let handle = std::thread::spawn(move || {
        for stream in server.incoming().take(requests) {
            let mut stream = stream.unwrap();
            let mut request = [0u8; 4096];
            let _ = stream.read(&mut request);
            stream.write_all(&response).unwrap();
        }
    });
    (url, handle)
}

#[test]
fn ignored_range_restarts_and_hash_failure_never_commits() {
    let root = crate::staging::create("download-test").unwrap();
    let hash = sha256_bytes(b"complete");
    let id = sha256_bytes(format!("fixture:{hash}:8").as_bytes());
    fs::write(root.join(format!("{id}.part")), b"bad").unwrap();
    let (url, server) = serve(
        b"HTTP/1.1 200 OK\r\nContent-Length: 8\r\nConnection: close\r\n\r\ncomplete".to_vec(),
        1,
    );
    let result = fetch_at(
        &root,
        Download {
            identity: "fixture",
            urls: vec![url],
            bytes: 8,
            sha256: &hash,
        },
        &AtomicBool::new(false),
        |_, _, _| {},
    )
    .unwrap();
    assert_eq!(fs::read(result).unwrap(), b"complete");
    server.join().unwrap();
    let (url, server) = serve(
        b"HTTP/1.1 200 OK\r\nContent-Length: 8\r\nConnection: close\r\n\r\ncorrupt!".to_vec(),
        2,
    );
    assert!(fetch_at(
        &root,
        Download {
            identity: "corrupt",
            urls: vec![url],
            bytes: 8,
            sha256: &hash
        },
        &AtomicBool::new(false),
        |_, _, _| {}
    )
    .is_err());
    server.join().unwrap();
    crate::staging::remove(root).unwrap();
}

#[test]
fn bad_range_fails_over_and_valid_206_resumes_original_prefix() {
    let root = crate::staging::create("range-failover-test").unwrap();
    let hash = sha256_bytes(b"complete");
    let id = sha256_bytes(format!("range:{hash}:8").as_bytes());
    fs::write(root.join(format!("{id}.part")), b"comp").unwrap();
    let (bad, first) = serve(b"HTTP/1.1 206 Partial Content\r\nContent-Range: bytes 0-7/8\r\nContent-Length: 8\r\nConnection: close\r\n\r\nwrong!!!".to_vec(), 2);
    let (good, second) = serve(b"HTTP/1.1 206 Partial Content\r\nContent-Range: bytes 4-7/8\r\nContent-Length: 4\r\nConnection: close\r\n\r\nlete".to_vec(), 1);
    let result = fetch_at(
        &root,
        Download {
            identity: "range",
            urls: vec![bad, good],
            bytes: 8,
            sha256: &hash,
        },
        &AtomicBool::new(false),
        |_, _, _| {},
    )
    .unwrap();
    assert_eq!(fs::read(result).unwrap(), b"complete");
    first.join().unwrap();
    second.join().unwrap();
    crate::staging::remove(root).unwrap();
}

#[test]
fn cancelled_transfer_keeps_partial_but_never_publishes_verified_file() {
    let root = crate::staging::create("download-cancel-test").unwrap();
    let bytes = vec![42u8; 128 * 1024];
    let hash = sha256_bytes(&bytes);
    let id = sha256_bytes(format!("cancel:{hash}:{}", bytes.len()).as_bytes());
    let mut response = format!(
        "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        bytes.len()
    )
    .into_bytes();
    response.extend(&bytes);
    let (url, server) = serve(response, 1);
    let cancel = AtomicBool::new(false);
    let result = fetch_at(
        &root,
        Download {
            identity: "cancel",
            urls: vec![url],
            bytes: bytes.len() as u64,
            sha256: &hash,
        },
        &cancel,
        |_, _, _| {
            cancel.store(true, Ordering::Release);
        },
    );
    assert!(result.is_err());
    assert!(root.join(format!("{id}.part")).is_file());
    assert!(!root.join(format!("{id}.verified")).exists());
    server.join().unwrap();
    crate::staging::remove(root).unwrap();
}
