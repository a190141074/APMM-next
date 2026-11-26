/** 使用本轮发行副本验收导入会话真实重启、密码重验、版本确认与逐项去重；只写入 B 盘夹具。 */
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statfsSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  copyVerifiedBuild,
  launchIsolated,
} from "./browser-comments-native-runtime.mjs";
import {
  createFixture,
  fixturePng,
} from "./browser-comments-native-fixture.mjs";

for (const name of [
  "APMM_BUILD_REPORT",
  "APMM_BACKGROUND_LAUNCHER",
  "APMM_TEST_PYTHON",
]) {
  assert.ok(
    process.env[name] && existsSync(process.env[name]),
    `必须指定存在的 ${name}`,
  );
}
const work = path.resolve(process.env.APMM_WORK_DIR || "B:/APMM-next-work");
const output = path.join(work, "reference-import-native", randomUUID());
assert.ok(
  output
    .toLowerCase()
    .startsWith((path.resolve("B:/APMM-next-work") + path.sep).toLowerCase()),
  "只允许 B 盘全新隔离目录",
);
const beforeSpace = space();
const { appDir, build, report: buildReport } = copyVerifiedBuild(output);
const fixture = createFixture(appDir, output);
const data = path.join(appDir, "data");
const secret = `fixture-only-${randomUUID()}`,
  wrongSecret = `wrong-${randomUUID()}`;
const checks = [],
  errors = [],
  launcherPids = [];
let runtime,
  passed = false,
  sessionId,
  firstAcceptedRevision;
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const manifestPath = (id) =>
  path.join(data, "import-sessions", id, "manifest.json");
const manifest = (id) => readJson(manifestPath(id));
const decisions = (value, selected = true) =>
  value.items.map((item) => ({
    id: item.id,
    selected,
    target: item.row.target || null,
  }));
const redact = (error) =>
  String(error?.stack || error)
    .replaceAll(secret, "[密码已隐藏]")
    .replaceAll(wrongSecret, "[密码已隐藏]");

/** 只统计普通文件，跳过重解析点，保留全部本轮证据而不清理共享缓存。 */
function bytesUnder(directory) {
  if (!existsSync(directory)) return 0;
  const stat = lstatSync(directory);
  if (stat.isSymbolicLink()) return 0;
  if (!stat.isDirectory()) return stat.size;
  return readdirSync(directory).reduce((sum, name) => {
    try {
      return sum + bytesUnder(path.join(directory, name));
    } catch (error) {
      if (error.code === "ENOENT") return sum;
      throw error;
    }
  }, 0);
}
function space() {
  return Object.fromEntries(
    ["B:/", "C:/", "D:/"].map((drive) => {
      try {
        const value = statfsSync(drive);
        return [drive, value.bavail * value.bsize];
      } catch (error) {
        return [drive, { unavailable: error.code }];
      }
    }),
  );
}
function inside(file, root = output) {
  const relative = path.relative(path.resolve(root), path.resolve(file));
  assert.ok(
    relative !== ".." &&
      !relative.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relative),
    "路径必须留在本轮隔离目录",
  );
}
async function start(name) {
  runtime = await launchIsolated(appDir, path.join(output, name));
  launcherPids.push(runtime.child.pid);
  runtime.page.on("pageerror", (error) => errors.push(redact(error)));
  const current = await runtime.call("workspace_snapshot");
  assert.equal(current.version, build.version);
  assert.equal(path.resolve(current.dataDir), data);
  const gameRoot = readJson(path.join(data, "library.json")).settings
    .modimgPath;
  assert.equal(path.resolve(gameRoot), fixture.game);
  inside(gameRoot);
  if (current.gameDir) inside(current.gameDir);
  return current;
}
async function stop() {
  if (!runtime) return;
  await runtime.stop();
  assert.notEqual(runtime.child.exitCode, null, "本轮启动器必须完全退出再重启");
  runtime = undefined;
}
async function completed(id, expected = "completed") {
  for (let attempt = 0; attempt < 1200; attempt++) {
    const task = (await runtime.call("tasks_list")).find(
      (value) => value.id === id,
    );
    if (task && !["queued", "running"].includes(task.status)) {
      assert.equal(task.status, expected, redact(task.message));
      return task;
    }
    await delay(100);
  }
  throw Error("导入验收任务超时");
}
async function task(kind, args, expected = "completed") {
  return completed(
    await runtime.call("task_execute", {
      kind,
      title: `导入会话原生验收：${kind}`,
      args,
    }),
    expected,
  );
}
async function targetRow() {
  const snapshot = await runtime.call("workspace_snapshot");
  assert.equal(
    path.resolve(readJson(path.join(data, "library.json")).settings.modimgPath),
    fixture.game,
  );
  return snapshot.resources.find(
    (row) => row.canonical === fixture.canonical && row.entityId === "10007",
  );
}
/** 检查实际会话和任务持久文件，不把密码缺席于界面当作没有落盘的证据。 */
async function noPersistedSecrets() {
  const sessions = path.join(data, "import-sessions");
  const files = [path.join(data, "tasks", "history.json")];
  function collect(directory) {
    if (!existsSync(directory)) return;
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      assert.ok(!lstatSync(file).isSymbolicLink());
      if (entry.isDirectory()) collect(file);
      else if (entry.name.endsWith(".json")) files.push(file);
    }
  }
  collect(sessions);
  for (const file of files.filter(existsSync)) {
    const raw = readFileSync(file, "utf8");
    assert.ok(
      !raw.includes(secret) && !raw.includes(wrongSecret),
      "会话或任务历史不得包含实际密码",
    );
    if (path.basename(file) === "manifest.json")
      assert.ok(
        !/"(?:password|passwordRequired|packageSources|decryptionKey)"\s*:/.test(
          raw,
        ),
        "即时密码状态不能写入持久会话",
      );
  }
  const tasks = JSON.stringify(await runtime.call("tasks_list"));
  assert.ok(!tasks.includes(secret) && !tasks.includes(wrongSecret));
  assert.ok(
    files.some((file) => file.endsWith("history.json") && existsSync(file)),
  );
}

try {
  const initial = await start("run-1");
  const row = initial.resources.find(
    (value) =>
      value.canonical === fixture.canonical && value.entityId === "10007",
  );
  assert.equal(row.files.length, 128);
  const selectedHash = fixture.files[127].hash;
  const packages = path.join(output, "packages");
  mkdirSync(packages, { recursive: true });
  const exported = (
    await task("package-export", {
      destination: path.join(packages, "resume.apmod"),
      password: secret,
      items: [
        {
          category: row.category,
          entityId: row.entityId,
          sectionKey: row.section,
          canonical: row.canonical,
          hash: selectedHash,
        },
      ],
      includeApplicationState: false,
      maxVolumeBytes: 16 * 1024 * 1024,
    })
  ).result;
  inside(exported.path);
  for (const file of exported.volumes || []) inside(file);
  const inspected = await runtime.call("package_import_inspect", {
    args: { path: exported.path, password: secret },
  });
  assert.equal(inspected.files.length, 1);
  assert.equal(inspected.files[0].hash, selectedHash);
  await runtime.call("remove_file", {
    args: {
      heroId: row.entityId,
      sectionKey: row.section,
      canonical: row.canonical,
      hash: selectedHash,
    },
  });
  assert.equal((await targetRow()).files.length, 127);
  assert.deepEqual(fixture.gameState(), fixture.beforeGame);
  checks.push("真实IPC导出并读取APMMOD包，仅移除B盘夹具中的非应用候选");

  const input = path.join(output, "inputs", `${fixture.canonical}.png`);
  mkdirSync(path.dirname(input), { recursive: true });
  const imageBytes = fixturePng(240);
  writeFileSync(input, imageBytes);
  const begun = await runtime.call("package_import_queue_begin");
  await runtime.call("package_import_queue_add", {
    args: { queueId: begun.queueId, path: exported.path, password: secret },
  });
  let session = await runtime.call("import_session_create", {
    args: {
      queueId: begun.queueId,
      paths: [input],
      target: null,
      dropMode: false,
    },
  });
  sessionId = session.id;
  assert.equal(session.items.length, 2);
  assert.equal(path.resolve(session.gameRoot), fixture.game);
  assert.ok(session.gameIdentity);
  session = await runtime.call("import_session_review", {
    args: {
      id: session.id,
      revision: session.revision,
      decisions: decisions(session),
      apply: false,
      accept: true,
    },
  });
  firstAcceptedRevision = session.revision;
  assert.equal(session.acceptedRevision, firstAcceptedRevision);
  await noPersistedSecrets();
  await stop();
  checks.push(
    "创建混合会话并接受版本后终止本轮真实进程，持久来源与选择保留且无密码",
  );

  await start("run-2");
  const resumed = await runtime.call("import_session_resume", {
    id: sessionId,
  });
  assert.equal(resumed.passwordRequired, true);
  assert.deepEqual(resumed.packageSources, [exported.path]);
  assert.ok(resumed.revision > firstAcceptedRevision);
  assert.equal(resumed.acceptedRevision, null);
  await assert.rejects(
    runtime.call("package_import_queue_preview", {
      args: { queueId: begun.queueId },
    }),
  );

  await runtime.page.locator('.nav-item[title="设置"]').click();
  await runtime.page
    .getByRole("tab", { name: "安全与维护", exact: true })
    .click();
  await runtime.page
    .getByRole("button", { name: "继续审查", exact: true })
    .click();
  const dialog = runtime.page.getByRole("dialog", {
    name: "导入审查会话",
    exact: true,
  });
  const passwordInput = dialog.locator('input[type="password"]');
  await passwordInput.waitFor();
  const lockedRevision = manifest(sessionId).revision;
  await passwordInput.fill(wrongSecret);
  await dialog
    .getByRole("button", { name: "校验原包并继续", exact: true })
    .click();
  await dialog
    .getByRole("status")
    .filter({ hasText: /密码错误|加密包已损坏/ })
    .waitFor();
  assert.equal(manifest(sessionId).revision, lockedRevision);
  await assert.rejects(
    runtime.call("package_import_queue_preview", {
      args: { queueId: begun.queueId },
    }),
  );
  await noPersistedSecrets();
  checks.push("真实重启后要求密码，真实React恢复界面错误密码不解锁也不改版本");

  await passwordInput.fill(secret);
  await dialog
    .getByRole("button", { name: "校验原包并继续", exact: true })
    .click();
  const confirm = dialog.getByRole("button", {
    name: "确认当前版本并导入",
    exact: true,
  });
  await confirm.waitFor();
  assert.equal(await dialog.locator('input[type="password"]').count(), 0);
  const unlocked = manifest(sessionId);
  assert.ok(unlocked.revision > lockedRevision);
  assert.equal(unlocked.acceptedRevision, null);
  const stale = await task(
    "import-session",
    { id: sessionId, revision: firstAcceptedRevision },
    "failed",
  );
  assert.match(stale.message, /尚未确认|变化|审查/);
  assert.equal((await targetRow()).files.length, 127);
  checks.push("正确密码重验原包和会话载荷，清空界面密码并使旧人工确认无法提交");

  await confirm.click();
  await dialog
    .getByRole("heading", { name: "处理完成", exact: true })
    .waitFor({ timeout: 120_000 });
  assert.match(await dialog.innerText(), /成功\s*2/);
  const done = manifest(sessionId);
  assert.equal(done.state, "completed");
  assert.ok(
    done.items.every((item) => item.phase === "completed" && item.result?.ok),
  );
  const expected = [
    ...fixture.files.map((file) => file.hash),
    hash(imageBytes),
  ].sort();
  assert.deepEqual(
    (await targetRow()).files.map((file) => file.hash).sort(),
    expected,
  );
  assert.deepEqual(fixture.gameState(), fixture.beforeGame);
  await runtime.page.screenshot({ path: path.join(output, "completed.png") });
  await task(
    "import-session",
    { id: sessionId, revision: done.revision },
    "failed",
  );
  await assert.rejects(
    runtime.call("import_session_resume", { id: sessionId }),
    /已经结束/,
  );
  assert.deepEqual(
    (await targetRow()).files.map((file) => file.hash).sort(),
    expected,
  );
  const listing = await runtime.call("import_sessions_list");
  assert.ok(!listing.sessions.some((value) => value.id === sessionId));
  await noPersistedSecrets();
  checks.push(
    "重新确认后图片和包各入库一次；重复提交与继续已完成会话均拒绝，隔离游戏摘要不变",
  );
  await dialog.getByRole("button", { name: "返回工作区", exact: true }).click();

  const broken = path.join(
    output,
    "inputs",
    "broken",
    `${fixture.canonical}.png`,
  );
  mkdirSync(path.dirname(broken), { recursive: true });
  writeFileSync(broken, fixturePng(242));
  let bad = await runtime.call("import_session_create", {
    args: { queueId: null, paths: [broken], target: null, dropMode: false },
  });
  const stableId = bad.items[0].id;
  bad = await runtime.call("import_session_review", {
    args: {
      id: bad.id,
      revision: bad.revision,
      decisions: decisions(bad),
      apply: false,
      accept: true,
    },
  });
  writeFileSync(broken, "damaged fixture PNG");
  bad = await runtime.call("import_session_resume", { id: bad.id });
  assert.equal(bad.items[0].id, stableId);
  assert.equal(bad.items[0].row.id, stableId);
  assert.equal(bad.items[0].row.status, "error");
  assert.equal(bad.acceptedRevision, null);
  assert.ok(
    (await runtime.call("import_sessions_list")).sessions.some(
      (value) => value.id === bad.id,
    ),
  );
  await runtime.call("import_session_review", {
    args: {
      id: bad.id,
      revision: bad.revision,
      decisions: decisions(bad, false),
      apply: false,
      accept: false,
    },
  });
  await runtime.call("import_session_discard", { id: bad.id });
  assert.deepEqual(
    (await targetRow()).files.map((file) => file.hash).sort(),
    expected,
  );
  await noPersistedSecrets();
  checks.push(
    "真实IPC图片变坏后的复查保留稳定Item/row ID，记录仍可读取、取消选择并结束",
  );
  assert.deepEqual(errors, []);
  passed = true;
} catch (error) {
  errors.push(redact(error));
  process.exitCode = 1;
} finally {
  await runtime?.page
    .screenshot({ path: path.join(output, "last-state.png") })
    .catch(() => {});
  await stop().catch((error) => {
    errors.push(redact(error));
    passed = false;
    process.exitCode = 1;
  });
  const afterGame = fixture.gameState();
  if (JSON.stringify(afterGame) !== JSON.stringify(fixture.beforeGame)) {
    errors.push("隔离游戏夹具摘要发生变化");
    passed = false;
    process.exitCode = 1;
  }
  writeFileSync(
    path.join(output, "report.json"),
    JSON.stringify(
      {
        passed,
        version: build.version,
        buildReport,
        output,
        checks,
        errors,
        launcherPids,
        sessionId,
        beforeGame: fixture.beforeGame,
        afterGame,
        beforeSpace,
        afterSpace: space(),
        outputBytes: bytesUnder(output),
      },
      null,
      2,
    ),
  );
}
console.log(JSON.stringify({ passed, output, checks, errors }, null, 2));
