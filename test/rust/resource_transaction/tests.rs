use super::*;
fn fixture_root() -> PathBuf {
    staging::create("resource-transaction-test").unwrap()
}
#[test]
fn interrupted_commit_keeps_durable_recovery_intent() {
    let root = fixture_root();
    let game = root.join("modimg");
    let data = root.join("data");
    ensure_dir(&game).unwrap();
    fs::write(game.join("cursor_up.png"), b"old").unwrap();
    let source = root.join("new.png");
    fs::write(&source, b"new").unwrap();
    let result = std::panic::catch_unwind(|| {
        apply_at(&data, &game, &[("cursor_up".into(), Some(source))], || {
            panic!("hard interruption")
        })
    });
    assert!(result.is_err());
    let journal_root = data.join("resource-transactions");
    assert!(journal_root.is_dir(), "中断后必须留下持久恢复意图");
    assert_eq!(crate::resource_journal::recover(&data).unwrap(), 1);
    assert_eq!(fs::read(game.join("cursor_up.png")).unwrap(), b"old");
}
#[test]
fn group_rolls_back_when_second_file_or_library_commit_fails() {
    let root = fixture_root();
    let game = root.join("modimg");
    let data = root.join("data");
    ensure_dir(&game).unwrap();
    fs::write(game.join("cursor_up.png"), b"original-up").unwrap();
    fs::write(game.join("cursor_down.png.disabled"), b"original-down").unwrap();
    let source = root.join("new.png");
    fs::write(&source, b"replacement").unwrap();
    let bad = vec![
        ("cursor_up".into(), Some(source.clone())),
        ("cursor_down".into(), Some(root.join("missing"))),
    ];
    assert!(apply_at(&data, &game, &bad, || Ok(())).is_err());
    assert_eq!(
        fs::read(game.join("cursor_up.png")).unwrap(),
        b"original-up"
    );
    let items = vec![
        ("cursor_up".into(), Some(source)),
        ("cursor_down".into(), None),
    ];
    assert!(apply_at(&data, &game, &items, || Err("模拟库写入失败".into())).is_err());
    assert_eq!(
        fs::read(game.join("cursor_down.png.disabled")).unwrap(),
        b"original-down"
    );
}
