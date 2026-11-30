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

#[cfg(not(debug_assertions))]
#[test]
fn release_work_root_stays_stable_after_temp_is_redirected() {
    let previous_work = std::env::var_os("APMM_WORK_DIR");
    let previous_temp = std::env::var_os("TEMP");
    let previous_tmp = std::env::var_os("TMP");
    std::env::remove_var("APMM_WORK_DIR");
    let expected = work_root();
    let redirected_temp = expected.join("temp");
    let actual = {
        std::env::set_var("APMM_WORK_DIR", &expected);
        std::env::set_var("TEMP", &redirected_temp);
        std::env::set_var("TMP", &redirected_temp);
        work_root()
    };
    if let Some(path) = previous_work {
        std::env::set_var("APMM_WORK_DIR", path);
    } else {
        std::env::remove_var("APMM_WORK_DIR");
    }
    if let Some(path) = previous_temp {
        std::env::set_var("TEMP", path);
    } else {
        std::env::remove_var("TEMP");
    }
    if let Some(path) = previous_tmp {
        std::env::set_var("TMP", path);
    } else {
        std::env::remove_var("TMP");
    }
    assert_eq!(actual, expected);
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
