/** 发行导入会话的部分失败续做、实际任务取消和提交中自有进程退出；只操作独占B盘副本。 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  NativeRun,
  accept,
  activeArgs,
  completed,
  fileHash,
  requirePartialCommit,
  resource,
  task,
  tree,
} from "./reference-native-helpers.mjs";
import { fixturePng } from "./browser-comments-native-fixture.mjs";

/** 来源各在独立目录，但使用同一真实槽位文件名；像素值范围与原库分离，哈希不会重复。 */
function images(run, label, from, count) {
  return Array.from({ length: count }, (_, index) => {
    const directory = path.join(run.output, label, String(index));
    mkdirSync(directory, { recursive: true });
    const file = path.join(directory, run.fixture.canonical + ".png");
    writeFileSync(file, fixturePng(from + index));
    return file;
  });
}
async function create(run, paths, queueId = null) {
  return run.runtime.call("import_session_create", {
    args: { queueId, paths, target: null, dropMode: false },
  });
}
function hashes(run) {
  return resource(run.library())
    .files.map((file) => file.hash)
    .sort();
}
async function submit(run, session) {
  return task(run, "import-session", {
    id: session.id,
    revision: session.revision,
  });
}
async function observe(run, mode, handler) {
  if (handler)
    await run.runtime.page.exposeFunction("referenceNativeBoundary", handler);
  await run.runtime.page.evaluate(async (mode) => {
    const internals = window.__TAURI_INTERNALS__;
    window.__referenceSessionProbe = {
      mode,
      events: [],
      attempts: [],
      accepted: false,
      stopped: false,
    };
    const probe = window.__referenceSessionProbe;
    probe.listener = await internals.invoke("plugin:event|listen", {
      event: "task-progress",
      target: { kind: "Any" },
      handler: internals.transformCallback((event) => {
        const value = event.payload;
        if (value.kind !== "import-session") return;
        probe.events.push(value);
        if (value.phase !== "between-items" || value.status !== "running")
          return;
        if (mode === "cancel" && !probe.accepted && !probe.requesting) {
          probe.requesting = true;
          internals
            .invoke("task_cancel", { id: value.id })
            .then(
              () => {
                probe.accepted = true;
                probe.attempts.push({
                  id: value.id,
                  revision: value.revision,
                  accepted: true,
                });
              },
              (error) =>
                probe.attempts.push({
                  id: value.id,
                  revision: value.revision,
                  accepted: false,
                  error: String(error),
                }),
            )
            .finally(() => (probe.requesting = false));
        } else if (mode === "hard-exit" && !probe.stopped) {
          probe.stopped = true;
          window.referenceNativeBoundary(value).catch(() => {});
        }
      }),
    });
  }, mode);
}

async function partialFailure() {
  const run = new NativeRun("reference-session-native-partial");
  let failure;
  try {
    const library = run.library();
    library.settings.modimgPath = "";
    writeFileSync(run.libraryPath, JSON.stringify(library));
    await run.start("partial-and-resume");
    const call = (...args) => run.runtime.call(...args),
      packageHash = run.fixture.files[127].hash;
    const game = tree(run.fixture.game),
      password = "fixture-only-native-partial";
    const exported = (
      await task(run, "package-export", {
        destination: path.join(run.output, "partial.apmod"),
        password,
        items: [
          {
            category: "heroes",
            entityId: "10007",
            sectionKey: "hand_card",
            canonical: run.fixture.canonical,
            hash: packageHash,
          },
        ],
        includeApplicationState: false,
        maxVolumeBytes: 16777216,
      })
    ).result;
    await call("remove_file", { args: activeArgs(packageHash) });
    const queue = await call("package_import_queue_begin");
    await call("package_import_queue_add", {
      args: { queueId: queue.queueId, path: exported.path, password },
    });
    const paths = images(run, "mixed-image", 240, 1),
      importedHash = fileHash(paths[0]);
    const session = await accept(
      run,
      await create(run, paths, queue.queueId),
      true,
    );
    assert.equal(session.gameRoot, "");
    assert.equal(session.gameIdentity, "");
    const firstTask = await submit(run, session),
      partial = run.manifest(session.id);
    const image = partial.items.find((item) => item.row.path),
      packageItem = partial.items.find((item) => !item.row.path);
    assert.equal(partial.state, "interrupted");
    assert.equal(image.phase, "completed");
    assert.equal(image.result.ok, true);
    assert.equal(packageItem.phase, "failed");
    assert.equal(packageItem.result.ok, false);
    assert.match(packageItem.result.reason, /未设置 modimg/);
    assert.ok(
      hashes(run).includes(importedHash) && !hashes(run).includes(packageHash),
    );
    const imageEntry = structuredClone(
      resource(run.library()).files.find((file) => file.hash === importedHash),
    );
    run.save("partial-result.json", { firstTask, partial });
    let resumed = await call("import_session_resume", { id: session.id });
    assert.equal(resumed.passwordRequired, false);
    resumed = await accept(run, resumed, false);
    await submit(run, resumed);
    const done = run.manifest(session.id);
    assert.equal(done.state, "completed");
    assert.ok(
      done.items.every((item) => item.phase === "completed" && item.result?.ok),
    );
    assert.deepEqual(
      resource(run.library()).files.find((file) => file.hash === importedHash),
      imageEntry,
    );
    assert.deepEqual(
      hashes(run),
      [...run.fixture.files.map((file) => file.hash), importedHash].sort(),
    );
    assert.deepEqual(tree(run.fixture.game), game);
    run.checks.push(
      "空modimg真实混合提交中图片先成功、包应用预检失败；importOnly续做仅补失败包，已完成图片元数据/身份不变且各摘要仅一次",
    );
    run.evidence = {
      sessionId: session.id,
      firstTaskStatus: firstTask.status,
      originalAcceptedRevision: session.revision,
      finalRevision: done.revision,
    };
  } catch (error) {
    failure = error;
  }
  await run.finish(failure);
  return !failure;
}

async function cancellation() {
  const run = new NativeRun("reference-session-native-cancel");
  let failure;
  try {
    await run.start("cancel-and-resume");
    const call = (...args) => run.runtime.call(...args),
      game = tree(run.fixture.game);
    const paths = images(run, "cancel-input", 128, 96);
    const session = await accept(run, await create(run, paths));
    await observe(run, "cancel");
    const id = await call("task_execute", {
      kind: "import-session",
      title: "导入取消原生补验",
      args: { id: session.id, revision: session.revision },
    });
    const cancelled = await completed(run.runtime, id, "cancelled");
    const probe = await run.runtime.page.evaluate(
      () => window.__referenceSessionProbe,
    );
    assert.ok(
      probe.accepted &&
        probe.attempts.some((entry) => entry.id === id && entry.accepted),
      "必须有真实task_cancel接受证据",
    );
    const partial = run.manifest(session.id),
      completedItems = partial.items.filter(
        (item) => item.phase === "completed",
      );
    assert.ok(
      completedItems.length > 0 && completedItems.length < paths.length,
    );
    assert.equal(partial.state, "interrupted");
    const stableItems = Object.fromEntries(
      completedItems.map((item) => [item.id, item]),
    );
    const stableFiles = resource(run.library()).files.filter((file) =>
      completedItems.some((item) => item.row.hash === file.hash),
    );
    run.save("accepted-cancellation.json", { cancelled, probe, partial });
    await run.runtime.page.evaluate(async () => {
      const probe = window.__referenceSessionProbe;
      probe.accepted = true;
      await window.__TAURI_INTERNALS__.invoke("plugin:event|unlisten", {
        event: "task-progress",
        eventId: probe.listener,
      });
    });
    const resumed = await accept(
      run,
      await call("import_session_resume", { id: session.id }),
    );
    await submit(run, resumed);
    const done = run.manifest(session.id);
    assert.equal(done.state, "completed");
    for (const [itemId, value] of Object.entries(stableItems))
      assert.deepEqual(
        done.items.find((item) => item.id === itemId),
        value,
      );
    for (const value of stableFiles)
      assert.deepEqual(
        resource(run.library()).files.find((file) => file.hash === value.hash),
        value,
      );
    assert.deepEqual(
      hashes(run),
      [
        ...run.fixture.files.map((file) => file.hash),
        ...paths.map(fileHash),
      ].sort(),
    );
    assert.deepEqual(tree(run.fixture.game), game);
    const beforeLate = {
      hashes: hashes(run),
      manifest: run.manifest(session.id),
      game: tree(run.fixture.game),
    };
    await delay(500);
    assert.deepEqual(
      {
        hashes: hashes(run),
        manifest: run.manifest(session.id),
        game: tree(run.fixture.game),
      },
      beforeLate,
    );
    assert.equal(
      (await call("tasks_list")).find((entry) => entry.id === id).status,
      "cancelled",
    );
    run.checks.push(
      "真实between-items任务取消被接受且终态cancelled；部分成功事实保留，续做完成不重复导入，迟到结果不改变已取消任务或最终库",
    );
    run.evidence = {
      sessionId: session.id,
      taskId: id,
      completedBeforeCancel: completedItems.length,
    };
  } catch (error) {
    failure = error;
  }
  await run.finish(failure);
  return !failure;
}

async function committingExit() {
  const run = new NativeRun("reference-session-native-hard-exit");
  let failure;
  try {
    await run.start("committing-exit");
    const game = tree(run.fixture.game);
    const paths = images(run, "exit-input", 128, 96);
    const session = await accept(run, await create(run, paths));
    let resolveExit,
      rejectExit,
      exitStarted = false;
    const exited = new Promise((resolve, reject) => {
      resolveExit = resolve;
      rejectExit = reject;
    });
    await observe(run, "hard-exit", async (event) => {
      if (exitStarted) return;
      exitStarted = true;
      try {
        const partial = run.manifest(session.id);
        requirePartialCommit(partial, event);
        await run.hardExit(partial, event);
        resolveExit();
      } catch (error) {
        rejectExit(error);
      }
    });
    const executing = run.runtime
      .call("task_execute", {
        kind: "import-session",
        title: "提交中硬退出原生补验",
        args: { id: session.id, revision: session.revision },
      })
      .catch(() => null);
    let timeout;
    try {
      await Promise.race([
        exited,
        new Promise(
          (_, reject) =>
            (timeout = setTimeout(
              () =>
                reject(
                  Error(
                    "未捕获真实部分提交边界；不得以审查态退出替代，需要仅test确定性检查点",
                  ),
                ),
              120000,
            )),
        ),
      ]);
    } finally {
      clearTimeout(timeout);
    }
    await executing;
    const persisted = run.manifest(session.id);
    assert.equal(persisted.state, "committing");
    const persistedDone = persisted.items.filter(
      (item) => item.phase === "completed",
    );
    assert.ok(persistedDone.length > 0 && persistedDone.length < paths.length);
    const savedFiles = structuredClone(resource(run.library()).files),
      savedHashes = hashes(run);
    run.save("post-hard-exit.json", {
      persisted,
      library: run.library(),
      vault: tree(path.join(run.data, "vault")),
    });
    await run.start("recover-after-hard-exit");
    let resumed = await run.runtime.call("import_session_resume", {
      id: session.id,
    });
    assert.equal(resumed.state, "interrupted");
    assert.equal(resumed.acceptedRevision, null);
    assert.deepEqual(hashes(run), savedHashes);
    for (const file of savedFiles)
      assert.deepEqual(
        resource(run.library()).files.find((entry) => entry.hash === file.hash),
        file,
      );
    for (const item of persistedDone)
      assert.deepEqual(
        resumed.items.find((entry) => entry.id === item.id),
        item,
      );
    run.save("resumed-after-hard-exit.json", resumed);
    resumed = await accept(run, resumed);
    await submit(run, resumed);
    const done = run.manifest(session.id);
    assert.equal(done.state, "completed");
    assert.deepEqual(
      hashes(run),
      [
        ...run.fixture.files.map((file) => file.hash),
        ...paths.map(fileHash),
      ].sort(),
    );
    for (const file of savedFiles)
      assert.deepEqual(
        resource(run.library()).files.find((entry) => entry.hash === file.hash),
        file,
      );
    assert.deepEqual(tree(run.fixture.game), game);
    const stable = {
      library: fileHash(run.libraryPath),
      vault: tree(path.join(run.data, "vault")),
      manifest: run.manifest(session.id),
      game: tree(run.fixture.game),
    };
    await run.stop();
    await run.start("idempotence-after-resume");
    assert.deepEqual(
      {
        library: fileHash(run.libraryPath),
        vault: tree(path.join(run.data, "vault")),
        manifest: run.manifest(session.id),
        game: tree(run.fixture.game),
      },
      stable,
    );
    await assert.rejects(
      run.runtime.call("import_session_resume", { id: session.id }),
      /已经结束/,
    );
    run.evidence.sessionId = session.id;
    run.evidence.completedAtExit = persistedDone.length;
    run.checks.push(
      "真实between-items且磁盘仍committing/部分completed后仅kill自有launcher；发行重启resume保留已提交身份/条目，续做仅补余项，再次重启幂等",
    );
  } catch (error) {
    failure = error;
  }
  await run.finish(failure);
  return !failure;
}

const requested = process.env.APMM_REFERENCE_SESSION_CASE || "all";
assert.ok(["all", "partial", "cancel", "hard-exit"].includes(requested));
if (requested === "partial") await partialFailure();
else if (requested === "cancel") await cancellation();
else if (requested === "hard-exit") await committingExit();
else if (await partialFailure())
  if (await cancellation()) await committingExit();
