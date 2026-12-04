use super::*;
#[test]
fn default_work_root_uses_system_temp_instead_of_b_drive() {
    let previous = std::env::var_os("APMM_WORK_DIR");
    std::env::remove_var("APMM_WORK_DIR");
    let actual = work_root();
    if let Some(path) = previous {
        std::env::set_var("APMM_WORK_DIR", path);
    }
    assert_eq!(actual, std::env::temp_dir().join("apmm-next-work"));
}

#[test]
fn relaunched_host_resolves_the_same_root_even_without_an_override() {
    let system_temp = std::env::temp_dir().join("isolated-system-temp");
    let expected = system_temp.join("apmm-next-work");
    assert_eq!(root_for_temp(&system_temp), expected);
    assert_eq!(root_for_temp(&expected.join("temp")), expected);
    let unrelated = system_temp.join("my-project/temp");
    assert_eq!(root_for_temp(&unrelated), unrelated.join("apmm-next-work"));
}

#[test]
fn legacy_handoff_preserves_an_absolute_work_root_paired_with_temp() {
    let work = std::env::temp_dir().join("legacy-custom-work");
    assert_eq!(
        resolve_work_root(&work.join("temp"), Some(&work), None),
        work
    );
}

#[test]
fn ordinary_startup_ignores_unpaired_and_relative_development_roots() {
    let temp = std::env::temp_dir().join("runtime-system-temp");
    let development = std::env::temp_dir().join("development-work");
    assert_eq!(
        resolve_work_root(&temp, Some(&development), None),
        temp.join("apmm-next-work")
    );
    assert_eq!(
        resolve_work_root(
            Path::new("relative/temp"),
            Some(Path::new("relative")),
            None
        ),
        PathBuf::from("relative/temp/apmm-next-work")
    );
}

#[test]
fn legacy_handoff_without_a_work_override_uses_only_the_temp_derived_pending_root() {
    let work = std::env::temp_dir().join("old-system-temp/apmm-next-work");
    let temp = work.join("temp");
    let nested = temp.join("apmm-next-work");
    let job =
        nested.join("staging/application-update-5d6e04b9-b5a0-45e2-a7aa-4b729d20b823/job.json");
    assert_eq!(resolve_work_root(&temp, None, Some(&job)), nested);
    for invalid in [
        work.join(
            "elsewhere/staging/application-update-5d6e04b9-b5a0-45e2-a7aa-4b729d20b823/job.json",
        ),
        nested.join("staging/application-update-not-a-uuid/job.json"),
        nested.join(
            "staging/application-update-5d6e04b9-b5a0-45e2-a7aa-4b729d20b823/nested/job.json",
        ),
        nested.join("staging/application-update-5d6e04b9-b5a0-45e2-a7aa-4b729d20b823/../job.json"),
    ] {
        assert_eq!(resolve_work_root(&temp, None, Some(&invalid)), work);
    }
    assert_eq!(resolve_work_root(&temp, None, None), work);
}

#[test]
fn commits_new_file_without_overwriting_existing_destination() {
    let root = create("copy-test").unwrap();
    let source = root.join("source");
    let target = root.join("target");
    fs::write(&source, b"verified payload").unwrap();
    copy_new(&source, &target).unwrap();
    assert_eq!(fs::read(&source).unwrap(), fs::read(&target).unwrap());
    fs::write(&source, b"other").unwrap();
    assert!(copy_new(&source, &target).is_err());
    assert_eq!(fs::read(&target).unwrap(), b"verified payload");
    remove(root).unwrap();
}
