/** 本轮发行副本的真实回收恢复、共享引用、重占保护、只读存储与资料合并验收。 */
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  NativeRun,
  activeArgs,
  fileHash,
  inside,
  json,
  resource,
  samePath,
  tree,
} from "./reference-native-helpers.mjs";
import { fixturePng } from "./browser-comments-native-fixture.mjs";
import { lockFile } from "./reference-native-lock.mjs";

const run = new NativeRun("reference-maintenance-native");
let failure, lock;
try {
  const initial = run.library(),
    target = resource(initial).files[127];
  target.info = {
    note: "回收完整资料夹具",
    provenance: {
      author: "fixture-author",
      authorUrls: ["https://example.invalid/author"],
      artist: "fixture-artist",
      artistUrls: [],
      sourceUrl: "https://example.invalid/work",
      version: "fixture-1",
      partId: "",
    },
  };
  target.classification = {
    manual: true,
    originalName: "原始显示名.png",
    confirmedRule: "heroes/10007/hand_card/UT_HandCard_10007",
  };
  resource(initial).files[126].info = {
    note: "",
    provenance: {
      author: "",
      authorUrls: [],
      artist: "",
      artistUrls: [],
      sourceUrl: "",
      version: "",
      partId: "",
    },
  };
  initial.externalBindings = {
    "fixture-only-binding": {
      hash: target.hash,
      slot: {
        category: "heroes",
        heroId: "10007",
        sectionKey: "hand_card",
        canonical: run.fixture.canonical,
      },
    },
  };
  writeFileSync(run.libraryPath, JSON.stringify(initial));
  await run.start("startup-1");
  const call = (...args) => run.runtime.call(...args);
  const game = tree(run.fixture.game),
    vaultRoot = path.join(run.data, "vault");

  const readonly = { index: fileHash(run.libraryPath), vault: tree(vaultRoot) };
  const usage = await call("storage_usage");
  const categories = [
    "vault",
    "index",
    "originals",
    "previews",
    "thumbnails",
    "derived-cache",
    "downloads",
    "apx-cache",
    "apx-records",
    "auxiliary",
    "recovery",
    "import-staging",
    "logs",
    "webview",
  ];
  assert.deepEqual(
    usage.entries.map((entry) => entry.category).sort(),
    categories.sort(),
  );
  assert.equal(
    usage.entries.find((entry) => entry.category === "vault").bytes,
    Object.values(readonly.vault).reduce((sum, file) => sum + file.bytes, 0),
  );
  assert.equal(
    usage.entries.find((entry) => entry.category === "index").bytes,
    readFileSync(run.libraryPath).length,
  );
  assert.equal(
    usage.bytes,
    usage.entries.reduce((sum, entry) => sum + entry.bytes, 0),
  );
  assert.deepEqual(
    { index: fileHash(run.libraryPath), vault: tree(vaultRoot) },
    readonly,
  );
  run.save("storage-usage.json", usage);
  run.checks.push(
    "真实storage_usage固定14类别、Vault/索引逻辑字节正确，调用不改索引或Vault",
  );

  const sentinel = randomUUID(),
    marker = "native-redaction-" + randomUUID();
  await call("log_client_error", {
    operation: marker,
    message:
      "password=" +
      sentinel +
      "; https://user:" +
      sentinel +
      "@example.invalid/a?token=" +
      sentinel +
      "&safe=visible",
    stack: 'api_key="' + sentinel + '"',
  });
  const logs = await call("logs_status");
  inside(logs.directory, run.data);
  const text = readdirSync(logs.directory)
    .filter((file) => file.endsWith(".jsonl"))
    .map((file) => readFileSync(path.join(logs.directory, file), "utf8"))
    .join("\n");
  assert.ok(
    text.includes(marker) &&
      text.includes("[REDACTED]") &&
      text.includes("safe=visible"),
  );
  assert.ok(!text.includes(sentinel), "实际日志不得含随机假秘密");
  run.evidence.redaction = { marker, secretAbsent: true };
  run.checks.push("真实log_client_error字段、URL凭据与查询哨兵在实际日志遮盖");

  const infoHash = run.fixture.files[126].hash,
    base = resource(run.library()).files.find(
      (file) => file.hash === infoHash,
    ).info;
  const current = structuredClone(base),
    draft = structuredClone(base);
  current.provenance.author = "窗口A作者";
  draft.note = "窗口B备注";
  const pngBefore = tree(vaultRoot);
  assert.equal(
    (
      await call("candidate_info_set", {
        args: activeArgs(infoHash),
        base,
        info: current,
      })
    ).saved,
    true,
  );
  const merged = await call("candidate_info_set", {
    args: activeArgs(infoHash),
    base,
    info: draft,
  });
  assert.equal(merged.saved, true);
  assert.equal(merged.info.provenance.author, current.provenance.author);
  assert.equal(merged.info.note, draft.note);
  const external = structuredClone(merged.info),
    conflictDraft = structuredClone(merged.info);
  external.note = "外部更新";
  conflictDraft.note = "保留本地草稿";
  await call("candidate_info_set", {
    args: activeArgs(infoHash),
    base: merged.info,
    info: external,
  });
  const beforeConflict = fileHash(run.libraryPath);
  const conflict = await call("candidate_info_set", {
    args: activeArgs(infoHash),
    base: merged.info,
    info: conflictDraft,
  });
  assert.equal(conflict.saved, false);
  assert.equal(conflict.proposed.note, conflictDraft.note);
  assert.equal(conflict.info.note, external.note);
  assert.ok(conflict.conflicts.some((field) => field.field === "note"));
  assert.equal(fileHash(run.libraryPath), beforeConflict);
  assert.deepEqual(tree(vaultRoot), pngBefore);
  assert.deepEqual(tree(run.fixture.game), game);
  run.save("candidate-info-merge.json", { merged, conflict });
  run.checks.push(
    "真实candidate_info_set非冲突合并、冲突保留草稿且无部分写入，PNG与游戏不变",
  );

  const before = run.library(),
    original = resource(before).files[127];
  const originalPath = inside(
    path.join(vaultRoot, original.relPath),
    run.output,
  );
  await call("remove_file", { args: activeArgs(original.hash) });
  const record = (await call("candidate_trash_list")).find((value) =>
    samePath(value.originalPath, originalPath),
  );
  assert.ok(record && record.canRestore && record.status === "ready");
  assert.equal(record.sharedReferences, 0);
  assert.ok(!existsSync(originalPath));
  const payload = path.join(run.data, "recycle-bin", record.id, "payload.bin");
  assert.equal(fileHash(payload), original.hash);
  assert.equal(resource(run.library()).files.length, 127);
  await run.stop();
  await run.start("restart-removed");
  assert.equal(resource(run.library()).files.length, 127);
  await run.runtime.page.locator('.nav-item[title="设置"]').click();
  await run.runtime.page
    .getByRole("tab", { name: "安全与维护", exact: true })
    .click();
  const panel = run.runtime.page.locator(
    'section[aria-labelledby="candidate-trash-title"]',
  );
  const row = panel
    .getByRole("article")
    .filter({ hasText: record.originalPath });
  await row.waitFor({ state: "visible" });
  assert.equal(await row.count(), 1, "真实 IPC 路径必须唯一定位回收记录");
  const details = row.locator("details");
  const summary = details.locator("summary");
  const restore = row.getByRole("button", {
    name: "恢复 " + original.sourceName,
    exact: true,
  });
  await summary.waitFor({ state: "visible" });
  assert.equal(await details.getAttribute("open"), null);
  await row.getByText(original.sourceName, { exact: true }).waitFor();
  await row
    .getByText("原槽位 " + record.slot.canonical, { exact: true })
    .waitFor();
  await row
    .getByRole("status")
    .filter({ hasText: /^可恢复$/ })
    .waitFor();
  assert.equal(await row.getByRole("button", { name: "重试收尾" }).count(), 0);
  await restore.waitFor({ state: "visible" });
  assert.ok(await restore.isEnabled());
  await restore.focus();
  assert.ok(await restore.evaluate((node) => node === document.activeElement));
  await restore.press("Enter");
  assert.equal(await run.runtime.page.getByRole("alertdialog").count(), 0);
  await row
    .getByRole("status")
    .filter({ hasText: /^已恢复$/ })
    .waitFor();
  assert.equal(await details.getAttribute("open"), null);
  assert.ok(await restore.isDisabled());
  const result = (await call("candidate_trash_list")).find(
    (item) => item.id === record.id,
  );
  assert.equal(result.status, "restored");
  assert.equal(result.canRestore, false);
  assert.deepEqual(tree(run.fixture.game), game);

  const beforeDetails = {
    library: fileHash(run.libraryPath),
    vault: tree(vaultRoot),
    recycle: tree(path.join(run.data, "recycle-bin")),
    game: tree(run.fixture.game),
  };
  await summary.press("Space");
  await details.getByText(record.originalPath, { exact: true }).waitFor();
  await summary.press("Enter");
  assert.equal(await details.getAttribute("open"), null);
  assert.deepEqual(
    {
      library: fileHash(run.libraryPath),
      vault: tree(vaultRoot),
      recycle: tree(path.join(run.data, "recycle-bin")),
      game: tree(run.fixture.game),
    },
    beforeDetails,
  );
  const restored = resource(run.library()).files[127],
    expected = json(
      path.join(run.data, "recycle-bin", record.id, "intent.json"),
    ).candidate;
  expected.fsIdentity = restored.fsIdentity;
  assert.ok(restored.fsIdentity);
  assert.deepEqual(restored, expected);
  assert.deepEqual(run.library().externalBindings, before.externalBindings);
  assert.equal(fileHash(originalPath), original.hash);
  await call("candidate_trash_restore", { id: record.id });
  await call("candidate_trash_retry_cleanup", { id: record.id });
  await call("candidate_trash_retry_cleanup", { id: record.id });
  assert.equal(
    resource(run.library()).files.filter((file) => file.hash === original.hash)
      .length,
    1,
  );
  assert.deepEqual(tree(run.fixture.game), game);
  run.checks.push(
    "真实设置页折叠时按 Enter 直接恢复完整资料、原位置、映射与身份，查看详情无写入，重复恢复/收尾无重复候选",
  );

  const shared = resource(run.library(), "UT_HandCard_10008", "10008").files[0];
  await call("remove_file", {
    args: activeArgs(shared.hash, "UT_HandCard_10008", "10008"),
  });
  const sharedRecord = (await call("candidate_trash_list")).find(
    (value) => value.slot.heroId === "10008",
  );
  assert.equal(sharedRecord.sharedReferences, 1);
  assert.equal(fileHash(path.join(vaultRoot, shared.relPath)), shared.hash);
  await call("candidate_trash_restore", { id: sharedRecord.id });
  assert.deepEqual(tree(run.fixture.game), game);
  run.checks.push(
    "共享引用候选移除只改元数据，原载荷和当前应用保持，恢复无重复",
  );

  const blocked = resource(run.library()).files.find(
    (file) => file.hash === run.fixture.files[125].hash,
  );
  const blockedPath = path.join(vaultRoot, blocked.relPath);
  await call("remove_file", { args: activeArgs(blocked.hash) });
  const blockedRecord = (await call("candidate_trash_list")).find((value) =>
    samePath(value.originalPath, blockedPath),
  );
  writeFileSync(blockedPath, fixturePng(250));
  const externalHash = fileHash(blockedPath),
    beforeReject = fileHash(run.libraryPath);
  await assert.rejects(
    call("candidate_trash_restore", { id: blockedRecord.id }),
    /不同内容|拒绝覆盖/,
  );
  assert.equal(fileHash(blockedPath), externalHash);
  assert.equal(fileHash(run.libraryPath), beforeReject);
  assert.equal(
    fileHash(
      path.join(run.data, "recycle-bin", blockedRecord.id, "payload.bin"),
    ),
    blocked.hash,
  );
  await run.stop();
  await run.start("restart-restored-conflict");
  assert.equal(
    resource(run.library()).files.filter((file) => file.hash === original.hash)
      .length,
    1,
  );
  assert.equal(
    (await call("candidate_trash_list")).find((value) => value.id === record.id)
      .status,
    "restored",
  );
  assert.equal(fileHash(blockedPath), externalHash);
  assert.deepEqual(tree(run.fixture.game), game);
  run.checks.push(
    "不同内容重占拒绝覆盖，外部字节与恢复载荷保留；重启后记录与候选一致",
  );

  const active = resource(run.library()).activeHash,
    lockedGame = path.join(run.fixture.game, run.fixture.canonical + ".png");
  const lockedLibrary = fileHash(run.libraryPath),
    lockedVault = tree(vaultRoot);
  lock = await lockFile(lockedGame, run.output);
  let lockMessage;
  try {
    await call("remove_file", { args: activeArgs(active) });
  } catch (error) {
    lockMessage = String(error);
  }
  assert.ok(lockMessage);
  assert.ok(lockMessage.toLowerCase().includes(lockedGame.toLowerCase()));
  assert.match(lockMessage, /占用|共享|另一个程序|32|os error/i);
  assert.match(lockMessage, /重试|材料|中断|核对/);
  await lock.release();
  lock = undefined;
  assert.equal(fileHash(run.libraryPath), lockedLibrary);
  assert.deepEqual(tree(vaultRoot), lockedVault);
  assert.deepEqual(tree(run.fixture.game), game);
  run.evidence.gameLock = { path: lockedGame, message: lockMessage };
  run.checks.push(
    "真实Windows独占游戏槽位锁：活动移除失败保留库/Vault/游戏，错误含准确路径与材料/重试边界",
  );
} catch (error) {
  failure = error;
} finally {
  await lock?.release().catch((error) => {
    failure ||= error;
  });
}
await run.finish(failure);
