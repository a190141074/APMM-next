use super::*;

#[test]
fn startup_hint_reads_only_the_local_pointer_without_creating_lock_or_directory() {
    let root = crate::staging::create("startup-hint-test").unwrap();
    let data = root.join("data");
    assert!(startup_job_hint(&data).unwrap().is_none());
    assert!(!data.exists());
    let pointer = data.join("updates/pending.json");
    let job = root.join("staging/application-update-5d6e04b9-b5a0-45e2-a7aa-4b729d20b823/job.json");
    let original = serde_json::to_vec(&serde_json::json!({"job":job})).unwrap();
    fs::create_dir_all(pointer.parent().unwrap()).unwrap();
    fs::write(&pointer, &original).unwrap();
    assert_eq!(startup_job_hint(&data).unwrap(), Some(job));
    assert_eq!(fs::read(&pointer).unwrap(), original);
    assert!(!data.join("updates/records.lock").exists());
    crate::staging::remove(root).unwrap();
}

#[test]
fn startup_hint_preserves_corrupt_and_wrong_type_pointers_for_standard_recovery() {
    let root = crate::staging::create("startup-hint-test").unwrap();
    let data = root.join("data");
    let pointer = data.join("updates/pending.json");
    fs::create_dir_all(pointer.parent().unwrap()).unwrap();
    fs::write(&pointer, b"{").unwrap();
    assert!(startup_job_hint(&data).is_err());
    assert_eq!(fs::read(&pointer).unwrap(), b"{");
    fs::remove_file(&pointer).unwrap();
    fs::create_dir(&pointer).unwrap();
    assert!(startup_job_hint(&data).is_err());
    assert!(pointer.is_dir());
    assert!(!data.join("updates/records.lock").exists());
    crate::staging::remove(root).unwrap();
}

struct Fixture {
    root: PathBuf,
    parent: PathBuf,
    install: PathBuf,
    data: PathBuf,
    job: Job,
}

impl Fixture {
    fn new(historical: bool) -> Self {
        let root = crate::staging::create("pending-record-test").unwrap();
        let install = root.join("app");
        let data = install.join("data");
        let parent = if historical {
            root.join("old-root/staging")
                .join(format!("application-update-{}", uuid::Uuid::new_v4()))
        } else {
            crate::staging::create("application-update").unwrap()
        };
        let job = Job {
            schema: 1,
            id: uuid::Uuid::new_v4().to_string(),
            source: parent.join("payload"),
            destination: install.clone(),
            backup: parent.join("backup"),
            pid: 0,
            version: "0.4.18".into(),
            files: vec![],
            existed: vec![],
            status: "complete".into(),
            message: "更新完成".into(),
            kind: "portable".into(),
            data_directory: Some(data.clone()),
            installer: None,
        };
        fs::create_dir_all(data.join("updates")).unwrap();
        if !historical {
            fs::create_dir_all(&job.source).unwrap();
        }
        Self {
            root,
            parent,
            install,
            data,
            job,
        }
    }
    fn path(&self) -> PathBuf {
        self.parent.join("job.json")
    }
    fn pointer(&self, id: Option<&str>) {
        portable_update::write_json(
            &self.data.join("updates/pending.json"),
            &Pending {
                job: self.path(),
                id: id.map(str::to_owned),
            },
        )
        .unwrap();
    }
    fn records(&self) -> Records<'_> {
        Records::open(&self.data, true).unwrap().unwrap()
    }
    fn receipt(&self, name: &str, job: &Job) {
        portable_update::write_json(&self.data.join("updates").join(name), job).unwrap();
    }
    fn resolve(&self) -> Result<Option<(PathBuf, Job)>, String> {
        self.records().resolve(&self.install, "portable")
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        if !self.parent.starts_with(&self.root) {
            crate::staging::remove(&self.parent).unwrap();
        }
        crate::staging::remove(&self.root).unwrap();
    }
}

#[test]
fn historical_read_receipt_closes_old_pointer_without_touching_old_stage() {
    let f = Fixture::new(true);
    f.pointer(None);
    let read = format!("result-read-{}.json", uuid::Uuid::new_v4());
    f.receipt(&read, &f.job);
    fs::create_dir_all(&f.parent).unwrap();
    fs::write(f.path(), b"obsolete job file").unwrap();
    assert!(f.resolve().unwrap().is_none());
    assert!(f.resolve().unwrap().is_none());
    assert!(f.records().claim().unwrap().is_null());
    assert_eq!(fs::read(f.path()).unwrap(), b"obsolete job file");
    assert!(f.data.join("updates").join(read).is_file());
}

#[test]
fn unread_failure_survives_cleanup_and_is_delivered_once() {
    let mut f = Fixture::new(true);
    f.job.status = "rolled-back".into();
    f.job.message = "新版启动失败，已恢复原版".into();
    f.pointer(Some(&f.job.id));
    f.receipt("last-result.json", &f.job);
    assert!(f.resolve().unwrap().is_none());
    assert!(f.data.join("updates/last-result.json").is_file());
    let first = f.records().claim().unwrap();
    assert_eq!(first["message"], f.job.message);
    assert!(f.records().claim().unwrap().is_null());
}

#[test]
fn records_from_another_task_or_installation_do_not_close_the_pointer() {
    let f = Fixture::new(true);
    f.pointer(Some(&f.job.id));
    for index in 0..7 {
        let mut other = f.job.clone();
        match index {
            0 => other.id = uuid::Uuid::new_v4().to_string(),
            1 => other.source = f.root.join("other/payload"),
            2 => other.backup = f.root.join("other/backup"),
            3 => other.destination = f.root.join("other"),
            4 => other.data_directory = Some(f.root.join("other/data")),
            5 => other.status = "recovery-required".into(),
            _ => other.kind = "msi".into(),
        }
        f.receipt("last-result.json", &other);
        assert!(f.resolve().is_err());
        assert!(f.data.join("updates/pending.json").is_file());
    }
}

#[test]
fn live_interrupted_job_remains_recoverable_despite_a_stale_receipt() {
    let mut f = Fixture::new(false);
    f.pointer(None);
    f.receipt("last-result.json", &f.job);
    for status in [
        "new",
        "prepared",
        "applying",
        "awaiting-startup",
        "recovery-required",
    ] {
        f.job.status = status.into();
        portable_update::write_json(&f.path(), &f.job).unwrap();
        let (_, active) = f.resolve().unwrap().unwrap();
        assert_eq!(active.status, status);
        assert!(f.data.join("updates/pending.json").is_file());
    }
}

#[test]
fn live_completion_waits_for_published_receipt_and_never_rewrites_it() {
    let f = Fixture::new(false);
    f.pointer(Some(&f.job.id));
    portable_update::write_json(&f.path(), &f.job).unwrap();
    assert!(f.resolve().unwrap().is_some());
    f.receipt("last-result.json", &f.job);
    assert!(f.resolve().unwrap().is_none());
    assert_eq!(f.records().claim().unwrap()["id"], f.job.id);
}

#[test]
fn corrupt_pending_or_unread_result_remain_available_for_diagnosis() {
    let f = Fixture::new(true);
    let pointer = f.data.join("updates/pending.json");
    fs::write(&pointer, b"{").unwrap();
    assert!(f.resolve().is_err());
    assert_eq!(fs::read(pointer).unwrap(), b"{");
    let result = f.data.join("updates/last-result.json");
    fs::write(&result, b"{").unwrap();
    assert!(f.records().claim().is_err());
    assert_eq!(fs::read(result).unwrap(), b"{");
}

#[test]
fn starting_another_update_preserves_old_unread_result_and_bridge_messages() {
    let f = Fixture::new(false);
    let previous =
        serde_json::json!({"status":"complete","version":"0.3.39","message":"桥接已完成"});
    portable_update::write_json(&f.data.join("updates/last-result.json"), &previous).unwrap();
    let records = f.records();
    records.publish(&f.path(), &f.job).unwrap();
    f.receipt("last-result.json", &f.job);
    assert_eq!(records.claim().unwrap()["id"], f.job.id);
    assert_eq!(records.claim().unwrap(), previous);
    assert!(records.claim().unwrap().is_null());
}

#[test]
fn broken_active_plan_and_acknowledgement_alone_cannot_discard_pending() {
    let f = Fixture::new(false);
    f.pointer(None);
    portable_update::write_json(
        &f.data
            .join("updates")
            .join(format!("ack-{}.json", f.job.id)),
        &serde_json::json!({"ready":true,"version":f.job.version}),
    )
    .unwrap();
    assert!(f.resolve().is_err());
    fs::write(f.path(), "{").unwrap();
    f.receipt("last-result.json", &f.job);
    assert!(f.resolve().is_err());
    assert!(f.data.join("updates/pending.json").is_file());
}

#[test]
fn concurrent_readers_deliver_one_result_and_stale_failure_cannot_remove_new_pointer() {
    let f = Fixture::new(true);
    f.pointer(None);
    f.receipt("last-result.json", &f.job);
    let count = std::thread::scope(|scope| {
        let threads = (0..4)
            .map(|_| {
                scope.spawn(|| {
                    let records = f.records();
                    assert!(records.resolve(&f.install, "portable").unwrap().is_none());
                    !records.claim().unwrap().is_null()
                })
            })
            .collect::<Vec<_>>();
        threads
            .into_iter()
            .map(|t| usize::from(t.join().unwrap()))
            .sum::<usize>()
    });
    assert_eq!(count, 1);
    let records = f.records();
    records.publish(&f.path(), &f.job).unwrap();
    records
        .withdraw(&f.path(), &uuid::Uuid::new_v4().to_string())
        .unwrap();
    assert!(records.publish(&f.path(), &f.job).is_err());
    records.withdraw(&f.path(), &f.job.id).unwrap();
    assert!(!records.journal().exists());
}
