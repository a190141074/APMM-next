// 在独立 Windows desktop 验收发行副本；只读取游戏和既有全索引，不启动全量扫描。修改日期：2026-11-28。
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, statfsSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { createInterface } from "node:readline";
import { chromium } from "playwright";

const required = (name) => { assert.ok(process.env[name], `缺少 ${name}`); return process.env[name]; };
const build = JSON.parse(readFileSync(required("APMM_BUILD_REPORT"), "utf8"));
const plugin = JSON.parse(readFileSync(required("APMM_PLUGIN_BUILD_REPORT"), "utf8"));
const source = path.resolve(required("APMM_ASSET_SAMPLE"));
const game = path.resolve(required("APMM_ASSET_GAME"));
const launcher = required("APMM_BACKGROUND_LAUNCHER");
const python = required("APMM_TEST_PYTHON");
const version = readFileSync(new URL("../../VERSION", import.meta.url), "utf8").trim();
assert.equal(build.version, version, "必须验收本轮版本");
assert.equal(plugin.version, readFileSync(new URL("../../../APMM-plugin-asset-tool/VERSION", import.meta.url), "utf8").trim());
const work = path.resolve(required("APMM_WORK_DIR"));
assert.ok(work.toLowerCase().startsWith("b:\\apmm-next-work\\"), "验收输出必须使用 B 盘任务目录");
const runtimeTemp = path.resolve(required("APMM_RUNTIME_TEMP"));
assert.notEqual(path.parse(runtimeTemp).root.toLowerCase(), "b:\\", "正式应用临时目录必须使用非 B 盘");
const runtimeWork = path.join(runtimeTemp, "apmm-next-work");
const runtimeDrive = path.parse(runtimeTemp).root;
const space = () => Object.fromEntries([...new Set(["B:/", "C:/", runtimeDrive])].map((drive) => { const value = statfsSync(drive); return [drive, value.bavail * value.bsize]; }));
const beforeSpace = space();
const output = path.join(work, "native", randomUUID());
const app = path.join(output, "app");
const assets = path.join(app, "data/assets");
const hash = (file) => createHash("sha256").update(readFileSync(file)).digest("hex");
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const sourceIndex = JSON.parse(readFileSync(path.join(source, "workbench/index.json"), "utf8"));
const sourceIndexHash = hash(path.join(source, "workbench/index.json"));
assert.ok(sourceIndex.resources.length > 0);
cpSync(build.payload, app, { recursive: true });
for (const file of build.files) {
  assert.equal(readFileSync(path.join(app, file.path)).length, file.bytes);
  assert.equal(hash(path.join(app, file.path)), file.sha256);
}
assert.equal(hash(plugin.zip), plugin.sha256);
mkdirSync(path.join(assets, "workbench"), { recursive: true });
// 源文件身份包含纳秒时间戳，复制原始字节，避免 JavaScript 浮点数改变私有元数据。
cpSync(path.join(source, "workbench/index.json"), path.join(assets, "workbench/index.json"));
// 只复制清单明确指向的已验证原图，不复制游戏、缓存或插件私钥。
for (const row of sourceIndex.resources.filter((item) => item.status === "ready")) {
  assert.ok(row.imagePath && !path.isAbsolute(row.imagePath));
  const original = path.resolve(source, row.imagePath);
  assert.ok(original.startsWith(source + path.sep));
  assert.equal(hash(original), row.sha256);
  const destination = path.join(assets, row.imagePath);
  mkdirSync(path.dirname(destination), { recursive: true });
  cpSync(original, destination);
}
if (existsSync(path.join(source, "maps"))) cpSync(path.join(source, "maps"), path.join(assets, "maps"), { recursive: true });
// 部分失败使用隔离的来源故障注入，不能把它描述成真实游戏存在不支持项。Python 保留纳秒整数。
const faultId = "native-source-failure-fixture";
const injected = spawnSync(python, ["-X", "utf8", "-B", "-c", `
import copy, json, sys
from pathlib import Path
p = Path(sys.argv[1])
data = json.loads(p.read_text(encoding='utf-8'))
row = copy.deepcopy(next(r for r in data['resources'] if r.get('canonical') and r['status'] == 'ready'))
row.update(id='native-source-failure-fixture', name='APMM_NATIVE_SOURCE_FAILURE', category='unclassified', section='texture', canonical=None, resourceKey=None, entityId=None, entityName=None, imagePath=None, sha256=None, status='unsupported', diagnostic='隔离原生验收：注入不存在的来源对象。')
if 'groupRef' in row['source']:
    ref = row['source'].pop('groupRef')
    row['source'] = {**copy.deepcopy(data['sourceGroups'][ref]), **row['source']}
row['source'].update(mode='object', file='native-missing.asset', objectId='0')
data['resources'].append(row)
p.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
`, path.join(assets, "workbench/index.json")], { windowsHide: true, encoding: "utf8", env: { ...process.env, TEMP: path.join(work, "temp"), TMP: path.join(work, "temp") } });
assert.equal(injected.status, 0, injected.stderr);
writeFileSync(path.join(app, "data/library.json"), JSON.stringify({
  version: 1, heroes: {}, monsters: {}, settings: {
    updateAutoCheck: false, monitorDirectories: false, previewDownloadPrompt: false,
    modimgPath: path.join(game, "modimg"), pluginLocallowDir: process.env.APMM_ASSET_LOCALLOW || "",
  },
}));
const port = await new Promise((resolve) => {
  const server = createServer();
  server.listen(0, "127.0.0.1", () => { const value = server.address().port; server.close(() => resolve(value)); });
});
const child = spawn(python, ["-X", "utf8", "-B", launcher, path.join(app, "astral-mod-manager.exe"), path.join(output, "heartbeat.jsonl")], {
  cwd: app, windowsHide: true, stdio: ["pipe", "pipe", "pipe"], env: { ...process.env,
    // 模拟开发环境变量意外继承；正式构建必须以非 B 系统临时目录为准。
    APMM_WORK_DIR: "B:/APMM-next-work", TEMP: runtimeTemp, TMP: runtimeTemp,
    WEBVIEW2_USER_DATA_FOLDER: path.join(output, "webview"),
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port} --remote-debugging-address=127.0.0.1`,
  },
});
const exited = new Promise((resolve) => child.once("exit", resolve));
child.stderr.on("data", (data) => process.stderr.write(data));
let browser, page, native, cancelStart, workbenchCheck, passed = false;
const requested = [];
const checks = [], errors = [], taskResults = [];
try {
  native = await new Promise((resolve, reject) => {
    const lines = createInterface({ input: child.stdout });
    lines.once("line", (line) => { lines.close(); try { resolve(JSON.parse(line)); } catch (error) { reject(error); } });
    child.once("error", reject); child.once("exit", (code) => reject(Error(`启动器退出 ${code}`)));
  });
  for (let attempt = 0; attempt < 120; attempt++) {
    try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`); break; } catch { await delay(500); }
  }
  assert.ok(browser, "原生 WebView2 未就绪");
  for (let attempt = 0; attempt < 120 && !page; attempt++) {
    for (const candidate of browser.contexts().flatMap((context) => context.pages())) {
      if (await candidate.evaluate(() => !!window.__TAURI_INTERNALS__).catch(() => false)) { page = candidate; break; }
    }
    if (!page) await delay(250);
  }
  assert.ok(page, "未找到原生 IPC 页面");
  page.on("pageerror", (error) => errors.push(error.message));
  const call = (command, args = {}) => {
    if (command === "task_execute") {
      assert.ok(!["scan", "sync"].includes(args.args?.command), "本轮禁止全量扫描或分类同步");
      requested.push(structuredClone(args));
    }
    return page.evaluate(({ command, args }) => window.__TAURI_INTERNALS__.invoke(command, args), { command, args });
  };
  const waitTask = async (id) => {
    for (let attempt = 0; attempt < 1800; attempt++) {
      const value = (await call("tasks_list")).find((task) => task.id === id);
      if (value && !["queued", "running"].includes(value.status)) { taskResults.push(value); return value; }
      await delay(250);
    }
    throw Error(`任务超时 ${id}`);
  };
  const task = async (kind, title, args, expected = "completed") => {
    const result = await waitTask(await call("task_execute", { kind, title, args }));
    assert.equal(result.status, expected, JSON.stringify(result)); return result.result;
  };
  const welcome = page.getByRole("button", { name: "先进入工作区", exact: true });
  await welcome.waitFor(); await welcome.click();
  const changelog = page.getByRole("dialog", { name: "更新日志" });
  if (await changelog.isVisible()) await changelog.getByRole("button", { name: "关闭", exact: true }).click();
  assert.equal(path.resolve(await call("get_data_dir")), path.join(app, "data"));
  assert.equal((await call("workspace_snapshot")).version, version);
  assert.equal((await call("asset_workbench_check")).supported, false);
  checks.push("本轮 EXE 摘要、独立数据目录与未安装插件能力提示");
  if (process.env.APMM_OLD_PLUGIN_ZIP) {
    await task("aux-install", "隔离安装旧协议插件", { path: process.env.APMM_OLD_PLUGIN_ZIP });
    assert.equal((await call("auxiliary_status")).installed, true);
    const oldCheck = await call("asset_workbench_check");
    assert.equal(oldCheck.supported, false);
    assert.ok(oldCheck.message);
    checks.push("实际旧签名插件保持安装兼容并明确提示升级工作台能力");
  }
  await task("aux-install", "隔离安装本轮资产工具", { path: plugin.zip });
  assert.equal((await call("auxiliary_status")).version, plugin.version);
  const checked = await call("asset_workbench_check");
  workbenchCheck = checked;
  assert.equal(checked.supported, true, JSON.stringify(checked));
  assert.equal(checked.scopedExtraction, true, JSON.stringify(checked));
  assert.equal(typeof checked.needsScan, "boolean");
  // 既有全索引的未选来源可能已变化；保留实际提示，让正式提取逐项核验所选依赖。
  if (checked.needsScan) checks.push("旧全索引存在来源变化提示，保留提示并由正式提取校验所选来源");
  checks.push("签名插件安装与实际 capabilities/check 握手");
  const first = await call("asset_workbench_query", { query: { limit: 72 } });
  assert.equal(first.catalogFingerprint, sourceIndex.catalogFingerprint);
  assert.ok(first.total > 72); assert.equal(first.items.length, 72);
  const next = await call("asset_workbench_query", { query: { offset: 72, limit: 72 } });
  assert.ok(!next.items.some((row) => first.items.some((previous) => previous.id === row.id)));
  const known = sourceIndex.resources.find((row) => row.canonical && row.status === "ready" && row.width > 600);
  const sprite = sourceIndex.resources.find((row) => row.kind === "fgui-sprite" && row.status === "ready" && row.atlasId);
  const fresh = sourceIndex.resources.find((row) => row.canonical && row.status === "pending" && row.width <= 2048 && row.height <= 2048);
  assert.ok(known && sprite && fresh, "真实样本必须包含已提取官方纹理、FGUI 切片和尚未提取纹理");
  const scopes = [{ id: "native-combined", name: "真实组合范围", query: { ids: [known.id] }, queries: [{ ids: [known.id] }, { ids: [sprite.id] }] }];
  const saved = await call("asset_workbench_scopes", { scopes });
  assert.deepEqual(await call("asset_workbench_scopes"), saved);
  const selected = await call("asset_workbench_resolve", { scopes: saved, ids: [known.id] });
  assert.deepEqual(new Set(selected.ids), new Set([known.id, sprite.id]));
  checks.push("真实索引分类、72 项分页、组合范围去重与后端方案持久化");
  selected.ids.push(fresh.id);
  const extraction = await task("aux-run", "真实精确选择提取", { command: "extract-selection", ...selected });
  assert.equal(extraction.status, "ok", JSON.stringify(extraction));
  assert.ok(extraction.extracted >= 1, "必须实际解码至少一张新原图");
  assert.ok(extraction.reused >= 2, "已验证原图应复用");
  assert.ok(existsSync(path.join(runtimeWork, "staging")), "正式版资产事务必须落在系统临时目录的共享工作根");
  checks.push("正式版忽略继承的 B 盘开发覆盖，并让资产事务使用非 B 系统临时目录");
  const ready = await call("asset_workbench_query", { query: { ids: selected.ids } });
  assert.equal(ready.items.length, 3);
  for (const row of ready.items) { assert.equal(row.status, "ready"); assert.equal(hash(row.imagePath), row.sha256); }
  checks.push("原生队列执行真实插件精确提取，回读原图路径及摘要");
  const destination = path.join(output, "exports"); mkdirSync(destination);
  const exported = await task("aux-export", "原生导出含整图集", { ...selected, destination, includeAtlases: true });
  assert.equal(exported.status, "ok", JSON.stringify(exported));
  assert.ok(exported.exported >= 4);
  for (const file of exported.files) assert.equal(hash(path.join(exported.destination, file.file)), file.sha256);
  const secondExport = await task("aux-export", "重复导出不覆盖", { ...selected, destination });
  assert.notEqual(secondExport.destination, exported.destination);
  const forbidden = await task("aux-export", "拒绝向游戏导出", { ...selected, destination: game }, "failed");
  assert.equal(forbidden, null);
  checks.push("真实 PNG 导出、附加整图集、逐文件摘要与拒绝游戏目录/覆盖");
  const unsupported = { id: faultId };
  const partialId = await call("task_execute", { kind: "aux-run", title: "逐项失败保留成功", args: { command: "extract-selection", catalogFingerprint: selected.catalogFingerprint, ids: [known.id, unsupported.id] } });
  const partial = await waitTask(partialId);
  assert.equal(partial.status, "failed"); assert.equal(partial.result.status, "partial");
  assert.equal(partial.result.processed, 2);
  assert.deepEqual(partial.result.errors.map((item) => item.id), [unsupported.id]);
  const retry = await waitTask(await call("task_retry", { id: partialId }));
  assert.equal(retry.status, "failed"); assert.equal(retry.result.processed, 1);
  assert.deepEqual(retry.result.errors.map((item) => item.id), [unsupported.id]);
  checks.push("隔离来源故障经真实插件返回部分失败，重试只包含失败身份");
  const exportId = await call("task_execute", { kind: "aux-export", title: "部分导出重试保留操作类型", args: { catalogFingerprint: selected.catalogFingerprint, ids: [known.id, unsupported.id], destination, includeAtlases: true } });
  const partialExport = await waitTask(exportId);
  assert.equal(partialExport.status, "failed"); assert.equal(partialExport.result.status, "partial");
  assert.equal(partialExport.result.exported, 1);
  const exportRetry = await waitTask(await call("task_retry", { id: exportId }));
  assert.equal(exportRetry.kind, "aux-export"); assert.equal(exportRetry.status, "failed");
  assert.equal(exportRetry.result.failed, 1); assert.equal(exportRetry.result.exported, 0);
  assert.equal(path.toNamespacedPath(path.dirname(exportRetry.result.destination)), path.toNamespacedPath(destination));
  checks.push("部分导出重试仍执行导出，保留目标目录和精确失败范围");
  const beforeCancel = hash(path.join(assets, "workbench/index.json"));
  // 只选择有界的已知纹理；在实际逐项进度后取消，绝不为取消验收启动深度扫描。
  const cancelIds = sourceIndex.resources.filter((row) => row.canonical && row.status === "pending" && row.kind === "texture")
    .slice(0, 80).map((row) => row.id);
  assert.equal(cancelIds.length, 80);
  const cancelId = await call("task_execute", { kind: "aux-run", title: "取消有界精确提取", args: { command: "extract-selection", ids: cancelIds, catalogFingerprint: selected.catalogFingerprint } });
  for (let attempt = 0; attempt < 1200; attempt++) {
    const observed = (await call("tasks_list")).find((value) => value.id === cancelId);
    if (observed?.status === "running" && observed.phase === "extract" && observed.done >= 1) {
      cancelStart = observed;
      break;
    }
    assert.ok(!observed || ["queued", "running"].includes(observed.status), JSON.stringify(observed));
    await delay(250);
  }
  assert.ok(cancelStart, "必须观察到真实插件精确提取进度后再取消");
  await call("task_cancel", { id: cancelId });
  assert.equal((await waitTask(cancelId)).status, "cancelled");
  assert.equal(hash(path.join(assets, "workbench/index.json")), beforeCancel);
  checks.push("真实有界精确提取进度后取消，原索引完整；未提交scan/sync");
  // 故障验收结束后移除明确注入的记录，截图中的总数只显示真实扫描结果。
  const removedFault = spawnSync(python, ["-X", "utf8", "-B", "-c", `
import json, sys
from pathlib import Path
p = Path(sys.argv[1])
data = json.loads(p.read_text(encoding='utf-8'))
before = len(data['resources'])
data['resources'] = [row for row in data['resources'] if row['id'] != 'native-source-failure-fixture']
assert len(data['resources']) == before - 1
p.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
`, path.join(assets, "workbench/index.json")], { windowsHide: true, encoding: "utf8" });
  assert.equal(removedFault.status, 0, removedFault.stderr);
  await page.locator(".nav-item").filter({ hasText: "APMM 资产工具" }).first().click();
  await page.locator(".asset-tool-workbench").waitFor();
  await page.waitForFunction(() => Array.from(document.querySelectorAll("button")).some((button) => button.textContent.includes("扫描全部图片（较慢）") && !button.disabled));
  await page.getByRole("textbox", { name: "搜索图片名称或 ID" }).fill(known.name);
  await page.getByRole("listitem", { name: known.name, exact: true }).click();
  await page.waitForFunction(({ width, height }) => {
    const image = document.querySelector(".asset-tool-preview-canvas img");
    return image?.complete && image.naturalWidth === width && image.naturalHeight === height;
  }, { width: known.width, height: known.height });
  await page.getByRole("button", { name: "100%", exact: true }).click();
  const fullImage = await page.locator(".asset-tool-preview-canvas img").boundingBox();
  assert.equal(fullImage.width, known.width);
  assert.equal(fullImage.height, known.height);
  await page.locator(".asset-tool-preview-stage").evaluate((stage) => {
    stage.scrollLeft = (stage.scrollWidth - stage.clientWidth) / 2;
    stage.scrollTop = (stage.scrollHeight - stage.clientHeight) / 2;
  });
  await page.screenshot({ path: path.join(output, "native-full-png-100.png") });
  await page.getByRole("button", { name: "适应", exact: true }).click();
  await page.screenshot({ path: path.join(output, "native-workbench.png") });
  checks.push("正式 WebView 实际加载完整 PNG，原始像素尺寸与 100% 显示倍率一致");
  // 仅修改隔离索引来模拟后续版本的新发现；方案继续保存条件，不冻结文件名单。
  const dynamic = [{ id: "native-dynamic", name: "动态命名规则", query: { search: "APMM_NATIVE_FUTURE" } }];
  await call("asset_workbench_scopes", { scopes: dynamic });
  assert.deepEqual((await call("asset_workbench_resolve", { scopes: dynamic })).ids, []);
  const currentIndex = path.join(assets, "workbench/index.json");
  const beforeFuture = readFileSync(currentIndex);
  try {
    const future = spawnSync(python, ["-X", "utf8", "-B", "-c", `
import copy, json, sys
from pathlib import Path
p = Path(sys.argv[1])
data = json.loads(p.read_text(encoding='utf-8'))
row = copy.deepcopy(next(r for r in data['resources'] if r['id'] == sys.argv[2]))
row.update(id='native-future-record', name='APMM_NATIVE_FUTURE_0001', canonical=None, resourceKey=None)
data['resources'].append(row)
p.write_text(json.dumps(data, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
`, currentIndex, known.id], { windowsHide: true, encoding: "utf8" });
    assert.equal(future.status, 0, future.stderr);
    assert.deepEqual((await call("asset_workbench_resolve", { scopes: await call("asset_workbench_scopes") })).ids, ["native-future-record"]);
  } finally {
    writeFileSync(currentIndex, beforeFuture);
  }
  assert.equal(hash(currentIndex), createHash("sha256").update(beforeFuture).digest("hex"));
  checks.push("隔离索引模拟新增命名条目，已保存条件经真实 IPC 自动重匹配");
  assert.equal(hash(path.join(source, "workbench/index.json")), sourceIndexHash);
  assert.deepEqual(errors, []); passed = true;
} catch (error) { errors.push(error.stack || String(error)); throw error; }
finally {
  if (page && !page.isClosed()) await page.screenshot({ path: path.join(output, "last-state.png") }).catch(() => {});
  await browser?.close().catch(() => {});
  if (child.exitCode === null) child.stdin.end("stop\n");
  await exited;
  function bytes(directory) { return readdirSync(directory, { withFileTypes: true }).reduce((total, row) => { const file = path.join(directory, row.name); assert.ok(!lstatSync(file).isSymbolicLink()); return total + (row.isDirectory() ? bytes(file) : lstatSync(file).size); }, 0); }
  writeFileSync(path.join(output, "report.json"), JSON.stringify({ passed, output, version, pluginVersion: plugin.version, runtimeTemp, runtimeWork, native, cancelStart, workbenchCheck, build: build.sha256, plugin: plugin.sha256, source, sourceIndexHash, sourceIndexUnchanged: hash(path.join(source, "workbench/index.json")) === sourceIndexHash, checks, taskResults, requested, errors, beforeSpace, afterSpace: space(), outputBytes: bytes(output) }, null, 2));
}
console.log(JSON.stringify({ passed, output, checks, errors }, null, 2));
