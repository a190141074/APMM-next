/** 发行副本真实 IPC 验收 APX 安装、缓存元数据容差、取消和还原，绝不写入实际游戏。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  readFileSync,
  readdirSync,
  renameSync,
  statfsSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  copyVerifiedBuild,
  digest,
  launchIsolated,
} from "./browser-comments-native-runtime.mjs";
import {
  actualTarget,
  createApxFixture,
  inside,
  optional,
  platforms,
  treeHashes,
  writeInside,
} from "./browser-comments-apx-fixture.mjs";

const output = path.join(
  process.env.APMM_WORK_DIR || "B:/APMM-next-work/comments-completion-20261126",
  "apx-native",
  randomUUID(),
);
const sourceData =
  process.env.APMM_APX_FIXTURE_DATA_DIR || "D:/MOD/APMM-next/APMM-next/data";
const disk = () =>
  Object.fromEntries(
    ["B:/", "C:/", "D:/"].map((root) => {
      const space = statfsSync(root);
      return [root, Number(space.bavail) * Number(space.bsize)];
    }),
  );
const beforeDisk = disk();
assert.ok(beforeDisk["B:/"] > 2 * 1024 ** 3, "APX隔离验收至少预留2GiB空间");
const { appDir, build, report } = copyVerifiedBuild(output);
const checks = [],
  errors = [];
let runtime,
  fixture,
  passed = false;
const evidence = {
  version: build.version,
  buildReport: report,
  output,
  sourceData,
  beforeDisk,
  checks,
  errors,
};
try {
  fixture = await createApxFixture(appDir, output, sourceData);
  evidence.preflight = fixture.preflight;
  evidence.cacheCopyBytes = fixture.copyBytes;
  const beforeGames = Object.fromEntries(
    platforms
      .filter((p) => p !== "CN_ANDROID")
      .map((p) => [p, treeHashes(fixture.roots[p].root)]),
  );
  runtime = await launchIsolated(appDir, output);
  const { call, page } = runtime;
  page.on("pageerror", (error) => errors.push(error.message));
  const status = (platform) => call("plugin_status", { platform });
  const waitTask = async (id, expected = "completed") => {
    for (let attempt = 0; attempt < 600; attempt++) {
      const task = (await call("tasks_list")).find((row) => row.id === id);
      if (task && !["queued", "running"].includes(task.status)) {
        assert.equal(task.status, expected, JSON.stringify(task));
        return task;
      }
      await delay(200);
    }
    throw Error(`APX任务未结束：${id}`);
  };
  const task = async (kind, args, expected = "completed") =>
    waitTask(
      await call("task_execute", { kind, title: `隔离APX验收 ${kind}`, args }),
      expected,
    );
  for (const platform of platforms.filter((p) => p !== "CN_ANDROID")) {
    const current = await status(platform);
    assert.equal(current.directoryError, null, platform);
    for (const field of ["locallowDir", "gameDataDir", "gameRootDir"])
      inside(output, current[field]);
    for (const file of current.files) {
      inside(output, file.target);
      const entry = fixture.manifests[platform].files.find(
        (row) => row.relative_path === file.relativePath,
      );
      assert.equal(
        path.resolve(file.target),
        actualTarget(fixture.roots[platform], entry),
      );
    }
  }
  checks.push(
    "五个桌面渠道的三个目录及全部实际落点均在本轮B盘，六渠道缓存逐文件验证后复制",
  );
  for (const platform of ["CN_STEAM", "CN_TAPTAP", "CN_BILIBILI"]) {
    const manifest = fixture.manifests[platform];
    const expected = manifest.files.filter((entry) => !optional(entry));
    const installed = (await task("apx-install", { platform })).result;
    assert.equal(installed.localPluginVersion, manifest.version);
    assert.equal(installed.installedFiles, expected.length);
    for (const entry of expected)
      assert.equal(
        digest(actualTarget(fixture.roots[platform], entry)),
        entry.sha256,
      );
    const receipt = path.join(
      fixture.data,
      "plugins",
      platform,
      "installed-receipt.json",
    );
    const receiptValue = JSON.parse(readFileSync(receipt, "utf8"));
    assert.equal(receiptValue.manifest.version, manifest.version);
    for (const target of receiptValue.targets) inside(output, target);
    const backups = path.join(fixture.data, "plugins", platform, "backup");
    assert.ok(readdirSync(backups).length > 0, "成功安装必须保留原文件备份");
    const backupHashes = Object.values(treeHashes(backups));
    for (const entry of expected) {
      const relative = path.relative(
        fixture.roots[platform].root,
        actualTarget(fixture.roots[platform], entry),
      );
      const previous = beforeGames[platform][relative];
      if (previous !== entry.sha256)
        assert.ok(
          backupHashes.includes(previous),
          "被覆盖的安装前文件必须出现在备份中",
        );
    }
    checks.push(
      `${platform} 完整云端清单编排、已校验缓存安装、备份和成功收据通过`,
    );
  }
  const platform = "CN_STEAM",
    manifest = fixture.manifests[platform],
    roots = fixture.roots[platform];
  const info = manifest.files.filter((entry) =>
    entry.relative_path.endsWith("/__info"),
  );
  assert.equal(info.length, 2);
  const receiptPath = path.join(
    fixture.data,
    "plugins",
    platform,
    "installed-receipt.json",
  );
  const receiptBeforeChanges = readFileSync(receiptPath, "utf8");
  for (const [index, entry] of info.entries())
    writeInside(
      output,
      actualTarget(roots, entry),
      Buffer.from(
        `fixture game metadata changed after equivalent launch ${index} ${"x".repeat(index * 17)}`,
      ),
    );
  let current = await status(platform);
  assert.equal(current.localPluginVersion, manifest.version);
  assert.equal(current.installedFiles, current.totalFiles);
  assert.ok(current.files.every((file) => !file.validationError));
  assert.equal(readFileSync(receiptPath, "utf8"), receiptBeforeChanges);
  checks.push(
    "两个__info在隔离夹具中改变内容和大小后不误报，安装版本和收据不变；不冒充实际游戏启动",
  );
  if (process.env.APMM_APX_REAL_INFO_DIR) {
    const samples = [];
    for (const entry of info) {
      const source = path.join(
        process.env.APMM_APX_REAL_INFO_DIR,
        entry.target_path,
      );
      const content = readFileSync(source);
      const hash = digest(source);
      assert.notEqual(hash, entry.sha256, "真实缓存样本必须已有清单摘要差异");
      writeInside(output, actualTarget(roots, entry), content);
      samples.push({
        source,
        bytes: content.length,
        sha256: hash,
        expectedSha256: entry.sha256,
      });
    }
    current = await status(platform);
    assert.equal(current.localPluginVersion, manifest.version);
    assert.equal(current.installedFiles, current.totalFiles);
    assert.ok(current.files.every((file) => !file.validationError));
    evidence.existingGameInfoSamples = samples;
    checks.push(
      "只读复制真实游戏已有摘要差异的两份__info到B盘，正式IPC仍判完整安装；未启动或修改真实游戏",
    );
  }
  const target = actualTarget(roots, info[0]),
    moved = `${target}.acceptance-backup`;
  renameSync(target, moved);
  try {
    current = await status(platform);
    assert.equal(current.localPluginVersion, null);
    assert.equal(current.installedFiles + 1, current.totalFiles);
  } finally {
    renameSync(moved, target);
  }
  const payload = manifest.files.find((entry) =>
    entry.relative_path.endsWith("/__data"),
  );
  const payloadTarget = actualTarget(roots, payload),
    payloadBytes = readFileSync(payloadTarget);
  writeInside(output, payloadTarget, Buffer.from("invalid payload"));
  try {
    current = await status(platform);
    assert.equal(current.localPluginVersion, null);
    assert.ok(
      current.files.find((file) => file.relativePath === payload.relative_path)
        .validationError,
    );
  } finally {
    writeInside(output, payloadTarget, payloadBytes);
  }
  checks.push("__info缺失仍不完整；__data内容破坏仍严格校验失败");
  await task("apx-install", { platform });
  const noOpFiles = treeHashes(roots.root),
    noOpReceipt = readFileSync(receiptPath, "utf8");
  assert.ok(
    manifest.files
      .filter((entry) => !optional(entry))
      .every((entry) => digest(actualTarget(roots, entry)) === entry.sha256),
    "取消前安装计划确实没有待复制文件",
  );
  const queued = await page.evaluate(async () => {
    const invoke = (command, args) =>
      window.__TAURI_INTERNALS__.invoke(command, args);
    const blocker = await invoke("task_execute", {
      kind: "apx-cache",
      title: "为取消验收占用任务队列",
      args: { platform: "CN_TAPTAP" },
    });
    const cancelled = await invoke("task_execute", {
      kind: "apx-install",
      title: "取消无复制安装",
      args: { platform: "CN_STEAM" },
    });
    const snapshot = (await invoke("tasks_list")).find(
      (row) => row.id === cancelled,
    );
    if (snapshot?.status !== "queued")
      throw Error("取消任务未处于队列，不能宣称覆盖排队取消");
    await invoke("task_cancel", { id: cancelled });
    return { blocker, cancelled, snapshot };
  });
  await waitTask(queued.blocker);
  await waitTask(queued.cancelled, "cancelled");
  assert.deepEqual(treeHashes(roots.root), noOpFiles);
  assert.equal(readFileSync(receiptPath, "utf8"), noOpReceipt);
  evidence.noOpCancel = queued;
  checks.push(
    "已安装且无需复制的APX任务在排队时取消，真实IPC终态取消，载荷及安装收据逐字节不变；不替代进入commit的竞争验证",
  );
  const exportPath = inside(output, path.join(output, "APX-native-export.zip"));
  const exported = await task("apx-export", {
    platform,
    destination: exportPath,
    useCached: true,
  });
  assert.ok(existsSync(exportPath));
  evidence.export = {
    path: exportPath,
    sha256: digest(exportPath),
    result: exported.result,
  };
  checks.push("真实APX缓存导出ZIP成功，目标仅为本轮B目录");
  for (const channel of ["CN_STEAM", "CN_TAPTAP", "CN_BILIBILI"]) {
    const restored = (await task("apx-restore", { platform: channel })).result;
    for (const entry of fixture.manifests[channel].restore_files.filter(
      (entry) => !optional(entry),
    ))
      assert.equal(
        digest(actualTarget(fixture.roots[channel], entry)),
        entry.sha256,
      );
    assert.equal(
      JSON.parse(
        readFileSync(
          path.join(fixture.data, "plugins", channel, "installed-receipt.json"),
          "utf8",
        ),
      ),
      null,
    );
    assert.equal(restored.localPluginVersion, null);
    checks.push(
      `${channel} 还原清单的原版文件SHA一致，安装收据清空；未声称卸载清单外依赖`,
    );
  }
  for (const channel of ["INT_STEAM", "CN_WEGAME"])
    assert.deepEqual(
      treeHashes(fixture.roots[channel].root),
      beforeGames[channel],
    );
  assert.deepEqual(errors, []);
  passed = true;
} catch (error) {
  errors.push(error.stack || String(error));
} finally {
  await runtime?.stop().catch((error) => {
    errors.push(String(error));
    passed = false;
  });
  evidence.afterDisk = disk();
  evidence.passed = passed;
  writeFileSync(
    path.join(output, "report.json"),
    JSON.stringify(evidence, null, 2),
  );
  console.log(JSON.stringify({ passed, output, checks, errors }));
}
if (!passed) process.exitCode = 1;
