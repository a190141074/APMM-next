// Modified by OpenAI — 2026-12-09
// 在冻结玩家库的 B 盘副本测量真实 IPC，并验证相似候选回收与恢复；不写真实游戏。
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { cloneRealLibrary, inventory } from "./browser-comments-real-library.mjs";
import { copyVerifiedBuild, digest, launchIsolated } from "./browser-comments-native-runtime.mjs";
import { assertWorkPath, measureStorage, summarize } from "./reference-metrics-helpers.mjs";
import { installProbe } from "./reference-metrics-webview.mjs";

assert.ok(process.env.APMM_SIMILARITY_WORK, "必须指定 B 盘 APMM_SIMILARITY_WORK");
const output = assertWorkPath(process.env.APMM_SIMILARITY_WORK);
const preparedFile = path.join(output, "prepared.json");
const json = (file) => JSON.parse(readFileSync(file, "utf8"));
const save = (file, value) => writeFileSync(file, JSON.stringify(value, null, 2) + "\n");
const sampleSlots = ["UT_HandCard_10001", "UT_HandCard_10003", "UT_HandCard_10005"];
function safeChild(root, relative) {
  const target = path.resolve(root, relative);
  assert.ok(target.startsWith(path.resolve(root) + path.sep), "路径超出隔离根");
  return target;
}
function copyFiles(source, target) {
  assertWorkPath(target); assert.ok(!existsSync(target), "拒绝覆盖已有夹具目录");
  mkdirSync(target, { recursive: true });
  for (const row of source.files) {
    const file = safeChild(target, row.path);
    mkdirSync(path.dirname(file), { recursive: true });
    copyFileSync(safeChild(source.root, row.path), file);
    assert.equal(digest(file), row.sha256);
  }
}
function assertSettings(settings, root) {
  function visit(value, key = "") {
    if (Array.isArray(value)) return value.forEach((child) => visit(child, key));
    if (value && typeof value === "object") return Object.entries(value).forEach(([name, child]) => visit(child, name));
    if (typeof value === "string" && /path|dir|root/i.test(key) && /^(?:[a-z]:[\\/]|\\\\)/i.test(value))
      assert.ok(path.resolve(value).toLowerCase().startsWith(path.resolve(root).toLowerCase() + path.sep), "存在真实外部目录设置：" + key);
  }
  visit(settings);
}
function isolateLibrary(library, root, game, version) {
  library.settings = { ...library.settings, modimgPath: game, assetRoot: "", outimgPath: "",
    pluginPlatform: null, pluginDirectories: {}, pluginRootDir: path.join(root, "apx-root"),
    pluginDataDir: path.join(root, "apx-data"), pluginLocallowDir: path.join(root, "apx-locallow"),
    pluginDirectoryDefaultPolicy: "keep", pluginDirectoryPolicies: {}, pluginDirectoryVersion: version,
    updateAutoCheck: false, monitorDirectories: true, previewDownloadPrompt: false, authorMode: false };
  assertSettings(library.settings, root); return library;
}
function assertRealSources(prepared) {
  assert.equal(digest(prepared.sources.library.path), prepared.sources.library.sha256, "真实库索引发生变化");
  for (const tree of [prepared.sources.vault, prepared.sources.game, prepared.maps].filter(Boolean))
    assert.deepEqual(inventory(tree.root), tree, "真实源目录发生变化：" + tree.root);
}
function prepare() {
  assert.ok(process.env.APMM_SIMILARITY_BASELINE && process.env.APMM_SCALE_SOURCE_DATA, "必须指定已安装基线程序目录和真实源 data 目录");
  assert.ok(!existsSync(output), "准备目标已存在，拒绝覆盖"); mkdirSync(output, { recursive: true });
  const spaceBefore = measureStorage("B:/", output);
  const baselineSource = path.resolve(process.env.APMM_SIMILARITY_BASELINE);
  const manifest = json(path.join(baselineSource, "release-manifest.json"));
  assert.equal(manifest.version, "0.4.26", "此对照固定使用安装中的 0.4.26");
  const root = path.join(output, "baseline"), app = path.join(root, "app"); mkdirSync(app, { recursive: true });
  for (const row of manifest.files) {
    assert.ok(!row.path.replaceAll("\\", "/").startsWith("data/"));
    const source = safeChild(baselineSource, row.path), target = safeChild(app, row.path);
    assert.equal(digest(source), row.sha256, "基线程序与安装清单不符");
    mkdirSync(path.dirname(target), { recursive: true }); copyFileSync(source, target);
    assert.equal(digest(target), row.sha256);
  }
  copyFileSync(path.join(baselineSource, "release-manifest.json"), path.join(app, "release-manifest.json"));
  const fixture = cloneRealLibrary(app, root);
  const sourceMaps = path.join(process.env.APMM_SCALE_SOURCE_DATA, "assets/maps");
  const maps = existsSync(sourceMaps) ? inventory(sourceMaps) : null;
  if (maps) copyFiles(maps, path.join(app, "data/assets/maps"));
  const library = isolateLibrary(json(path.join(fixture.data, "library.json")), root, fixture.game, manifest.version);
  save(path.join(fixture.data, "library.json"), library);
  const prepared = { schema: 1, baselineVersion: manifest.version, baselineRoot: root, baselineApp: app,
    baselineGame: fixture.game, sources: fixture.before, maps, fixture: fixture.summary,
    baselineProgram: manifest.files, spaceBefore, spaceAfter: measureStorage("B:/", output) };
  assertRealSources(prepared); save(preparedFile, prepared);
  console.log(JSON.stringify({ prepared: preparedFile, fixture: prepared.fixture }));
}
function logs(app) {
  const file = path.join(app, "data/logs/astral-mod-manager.jsonl");
  return existsSync(file) ? readFileSync(file, "utf8").trim().split(/\r?\n/).filter(Boolean).map(JSON.parse) : [];
}
async function settled(session, app, minimum, timeout = 120000) {
  const start = Date.now(); let previous = -1, quietSince = Date.now();
  while (Date.now() - start < timeout) {
    const status = await session.call("directory_sync_status");
    if (status.lastError) throw Error(status.lastError);
    const count = logs(app).filter((row) => row.operation === "directory.incremental").length;
    if (count !== previous || status.running) { quietSince = Date.now(); previous = count; }
    if (count >= minimum && !status.running && status.phase === "idle" && Date.now() - quietSince >= 1600)
      return { observedMs: Date.now() - start, status };
    await delay(100);
  }
  throw Error("隔离目录同步未在期限内稳定");
}
function processIo(root) {
  const heartbeat = readFileSync(path.join(root, "heartbeat.jsonl"), "utf8").trim().split(/\r?\n/).filter(Boolean).map(JSON.parse).at(-1);
  const script = ["import ctypes as c,sys,json", "from ctypes import wintypes as w", "k=c.WinDLL('kernel32',use_last_error=True)",
    "class IO(c.Structure):", " _fields_=[(name,c.c_ulonglong) for name in ['reads','writes','other','readBytes','writeBytes','otherBytes']]",
    "k.OpenProcess.argtypes=[w.DWORD,w.BOOL,w.DWORD];k.OpenProcess.restype=w.HANDLE",
    "k.GetProcessIoCounters.argtypes=[w.HANDLE,c.POINTER(IO)];k.GetProcessIoCounters.restype=w.BOOL", "k.CloseHandle.argtypes=[w.HANDLE]",
    "h=k.OpenProcess(0x1000,False,int(sys.argv[1]));v=IO()", "if not h or not k.GetProcessIoCounters(h,c.byref(v)): raise c.WinError(c.get_last_error())",
    "k.CloseHandle(h);print(json.dumps({name:getattr(v,name) for name,_ in v._fields_}))"].join("\n");
  const result = spawnSync(process.env.APMM_TEST_PYTHON, ["-X", "utf8", "-B", "-c", script, String(heartbeat.pid)], { encoding: "utf8", windowsHide: true });
  assert.equal(result.status, 0, result.stderr); return JSON.parse(result.stdout);
}
async function task(session, kind, args) {
  const id = await session.call("task_execute", { kind, title: "相似查重原生隔离验收", args }); const start = Date.now();
  while (Date.now() - start < 180000) {
    const row = (await session.call("tasks_list")).find((value) => value.id === id); assert.ok(row, "真实任务快照缺失");
    if (!["queued", "running"].includes(row.status)) return row;
    await delay(100);
  }
  throw Error("原生查重任务超时");
}
async function measureRound(root, app, game, selectedCanonical) {
  const session = await launchIsolated(app, root);
  try {
    await settled(session, app, 1);
    const initial = await session.call("workspace_snapshot");
    const row = initial.resources.find((value) => value.canonical === selectedCanonical);
    assert.ok(row?.files.length > 1 && !row.disabled, "真实同槽双候选不可用");
    const action = (hash) => ({ entityId: row.entityId, section: row.section, canonical: row.canonical, hash });
    const warmCount = logs(app).filter((entry) => entry.operation === "directory.incremental").length;
    await session.call("resources_apply", { items: [action(row.files[0].hash)] }); await settled(session, app, warmCount + 1);
    await installProbe(session.page);
    const ioBefore = processIo(root), logStart = logs(app).length, samples = [];
    for (let index = 0; index < 10; index++) {
      const count = logs(app).filter((entry) => entry.operation === "directory.incremental").length;
      const outputFile = path.join(game, row.canonical + ".png");
      assert.notEqual(digest(outputFile), row.files[(index + 1) % 2].hash, "计时样本必须切换到不同文件内容");
      const measured = await session.page.evaluate(async (item) => {
        const start = performance.now(); const delta = await window.__TAURI_INTERNALS__.invoke("resources_apply", { items: [item] });
        const commitIpcMs = performance.now() - start;
        if (!delta || delta.fullRefresh) await window.__TAURI_INTERNALS__.invoke("workspace_snapshot");
        return { commitIpcMs, appliedWithFallbackMs: performance.now() - start, delta };
      }, action(row.files[(index + 1) % 2].hash));
      if (initial.version !== "0.4.26") assert.ok(measured.delta && !measured.delta.fullRefresh, "新版正常应用没有返回局部增量");
      assert.equal(digest(path.join(game, row.canonical + ".png")), row.files[(index + 1) % 2].hash);
      const idle = await settled(session, app, count + 1);
      samples.push({ index, commitIpcMs: measured.commitIpcMs, appliedWithFallbackMs: measured.appliedWithFallbackMs, deltaFallback: !measured.delta || measured.delta.fullRefresh, settledObservedMs: idle.observedMs });
    }
    const ioAfter = processIo(root), runLogs = logs(app).slice(logStart);
    const probe = await session.page.evaluate(() => { const probe = window.__referenceMetricsProbe; clearInterval(probe.timer); return probe.stats; });
    const scans = runLogs.filter((entry) => entry.operation === "directory.incremental").map((entry) => JSON.parse(entry.detail));
    const result = { version: initial.version, canonical: row.canonical, samples, commitIpcMs: summarize(samples.map((entry) => entry.commitIpcMs)),
      backgroundSettledObservedMs: summarize(samples.map((entry) => entry.settledObservedMs)), scans,
      appliedWithFallbackMs: summarize(samples.map((entry) => entry.appliedWithFallbackMs)),
      fullScanCount: scans.filter((entry) => entry.force || entry.scan?.entries > 10).length,
      slowFullSnapshotLogs: runLogs.filter((entry) => entry.operation === "workspace.snapshot"),
      ipcCommands: probe.commandCalls, logicalRootProcessIo: Object.fromEntries(Object.keys(ioBefore).map((key) => [key, ioAfter[key] - ioBefore[key]])),
      logicalIoScope: "Windows 根进程逻辑 I/O 计数，包含缓存等传输；不是物理磁盘写入或寿命指标。",
      heartbeatLatenessMs: summarize(probe.heartbeat) };
    save(path.join(root, "application-measurement.json"), result); return { session, result };
  } catch (error) { await session.stop(); throw error; }
}
async function verifySimilarity(session, app, game) {
  const vault = path.join(app, "data/vault"), before = inventory(vault), gameBefore = inventory(game);
  const scan = await task(session, "candidate-similarity-scan", { category: null });
  assert.equal(scan.status, "completed", scan.message); assert.ok(scan.result?.scanId);
  const page = (offset, limit = 50) => session.call("candidate_similarity_results", { scanId: scan.result.scanId, threshold: 95, offset, limit });
  const first = await page(0), groups = [];
  for (let offset = 0; offset < first.totalGroups; offset += 50) groups.push(...(offset ? await page(offset) : first).groups);
  assert.equal(groups.length, first.totalGroups); assert.equal(new Set(groups.map((group) => group.id)).size, groups.length);
  const screenshotSamples = sampleSlots.map((canonical) => {
    const group = groups.find((value) => value.slot.canonical === canonical);
    assert.ok(group && group.candidates.length > 1, "截图近似候选未被找到：" + canonical);
    return { canonical, similarity: group.similarity, hashes: group.candidates.map((candidate) => candidate.hash) };
  });
  const protectedItem = groups.flatMap((group) => group.candidates).find((candidate) => candidate.protectedReasons.includes("当前应用"));
  assert.ok(protectedItem, "未发现可验证的当前应用保护");
  const rejected = await task(session, "candidate-similarity-clean", { scanId: scan.result.scanId, threshold: 95, candidateIds: [protectedItem.id] });
  assert.equal(rejected.status, "failed", "当前应用候选必须拒绝回收"); assert.deepEqual(inventory(vault).files, before.files);
  const removable = groups.filter((group) => group.candidates.length >= 2)
    .flatMap((group) => group.candidates.filter((candidate) => group.candidates.some((other) => other.id !== candidate.id)))
    .find((candidate) => !candidate.protectedReasons.length);
  assert.ok(removable, "缺少可回收的真实候选");
  const sourceHash = digest(removable.path), trashBefore = await session.call("candidate_trash_list");
  const clean = await task(session, "candidate-similarity-clean", { scanId: scan.result.scanId, threshold: 95, candidateIds: [removable.id] });
  assert.equal(clean.status, "completed", clean.message); assert.deepEqual(clean.result.removedIds, [removable.id]); assert.deepEqual(clean.result.errors, []);
  const trash = (await session.call("candidate_trash_list")).find((row) => !trashBefore.some((old) => old.id === row.id));
  assert.ok(trash?.canRestore); await session.call("candidate_trash_restore", { id: trash.id }); assert.equal(digest(removable.path), sourceHash);
  assert.deepEqual(inventory(vault).files, before.files, "恢复后 Vault 原始字节或路径不一致");
  assert.deepEqual(inventory(game).files, gameBefore.files, "查重回收改写了隔离游戏文件");
  const result = { scan: scan.result, groups: groups.length, screenshotSamples, protectedCandidateRejected: true,
    recoveredCandidate: { hash: removable.hash, sourceName: removable.sourceName }, restoredBytesMatch: true, gameUnchanged: true,
    scope: "真实 IPC 验证；不表示界面默认勾选或实际鼠标操作已验证。" };
  save(path.join(output, "similarity-roundtrip.json"), result); return result;
}
async function run() {
  const prepared = json(preparedFile), result = { prepared: preparedFile, passed: false }; let active;
  result.spaceBefore = measureStorage("B:/", output);
  try {
    const nextRoot = path.join(output, "current"), { appDir, build } = copyVerifiedBuild(nextRoot);
    const game = path.join(nextRoot, "real-modimg-copy");
    copyFiles(inventory(path.join(prepared.baselineApp, "data/vault")), path.join(appDir, "data/vault"));
    copyFiles(inventory(prepared.baselineGame), game);
    if (prepared.maps) copyFiles(inventory(path.join(prepared.baselineApp, "data/assets/maps")), path.join(appDir, "data/assets/maps"));
    const library = isolateLibrary(json(path.join(prepared.baselineApp, "data/library.json")), nextRoot, game, build.version);
    save(path.join(appDir, "data/library.json"), library); save(path.join(appDir, "data/migration.json"), {});
    const canonical = process.env.APMM_SIMILARITY_APPLY_SLOT || sampleSlots[0];
    active = await measureRound(prepared.baselineRoot, prepared.baselineApp, prepared.baselineGame, canonical);
    result.baseline = active.result; await active.session.stop(); active = null;
    active = await measureRound(nextRoot, appDir, game, canonical); result.current = active.result;
    assert.ok(result.current.scans.length >= 10);
    assert.ok(result.current.scans.every((scan) => !scan.force && scan.scan.entries <= 10 && scan.scan.compared <= 10), "新版正常单卡应用触发了广域核对");
    assert.ok(result.current.scans.every((scan) => scan.cachePersisted === false), "热通知重写整份校验缓存");
    result.similarity = await verifySimilarity(active.session, appDir, game); result.passed = true;
  } catch (error) { result.error = error.stack || String(error); process.exitCode = 1; }
  finally {
    if (active) await active.session.stop().catch((error) => { result.stopError = String(error); result.passed = false; process.exitCode = 1; });
    try { assertRealSources(prepared); result.realSourcesUnchanged = true; }
    catch (error) { result.sourceError = String(error); result.passed = false; process.exitCode = 1; }
    result.spaceAfter = measureStorage("B:/", output); save(path.join(output, "report.json"), result);
    console.log(JSON.stringify({ report: path.join(output, "report.json"), passed: result.passed, error: result.error }));
  }
}
if (process.argv.includes("--prepare")) prepare(); else await run();

