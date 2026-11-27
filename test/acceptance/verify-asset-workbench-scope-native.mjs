/** 首次无索引的真实范围验收。创建日期：2026-11-28。
 * 仅在新的 B 盘发行副本中安装签名插件、写索引、PNG、导出与 WebView 资料；
 * 游戏和基准只读，不复制旧索引，不改 IPC 返回值，结束只关闭本次 launcher Job。
 * 需取得本轮签名构建及执行授权后手动运行；node --check 不执行这些副作用。
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  copyVerifiedBuild,
  launchIsolated,
} from "./browser-comments-native-runtime.mjs";

import {
  required,
  hash,
  same,
  within,
  work,
  game,
  modimg,
  build,
  plugin,
  reference,
  referenceIndex,
  baselineHash,
  baseline,
  expectedFiles,
  query101,
  query102,
  files,
  space,
  rgba,
} from "./asset-workbench-scope-native-inputs.mjs";

const output = path.join(work, "scope-native", randomUUID());
mkdirSync(output, { recursive: true });
const beforeSpace = space(),
  runs = [],
  checks = [],
  errors = [];
let runtime;

/** 只旁观 WebView 的真实 IPC 请求与响应，不覆写 Tauri 只读方法。 */
function auditRequests(page, ledger) {
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (url.hostname !== "ipc.localhost") return;
    const entry = {
      command: decodeURIComponent(url.pathname.slice(1)),
      args: JSON.parse(request.postData() || "{}"),
      at: Date.now(),
    };
    ledger.push(entry);
    if (entry.command === "task_execute")
      request.response().then(async (response) => {
        try {
          entry.taskId = await response.json();
        } catch (error) {
          entry.error = String(error);
        }
      });
  });
}
async function calls() {
  return runs.at(-1).calls;
}
function noFullScan(ledger) {
  for (const entry of ledger)
    assert.ok(
      !["scan", "sync"].includes(
        entry.args?.args?.command ?? entry.args?.command,
      ),
      "禁止隐式全量任务：" + JSON.stringify(entry),
    );
}
async function waitTask(id, run) {
  for (let attempt = 0; attempt < 1800; attempt++) {
    const row = (await runtime.call("tasks_list")).find(
      (task) => task.id === id,
    );
    if (row && !["queued", "running"].includes(row.status)) {
      run.tasks.push(row);
      assert.equal(row.status, "completed", JSON.stringify(row));
      return row.result;
    }
    await delay(250);
  }
  throw Error("本次范围任务超时：" + id);
}
async function uiTask(command, run, click) {
  const before = (await calls()).length;
  await click();
  for (let attempt = 0; attempt < 120; attempt++) {
    const ledger = await calls();
    noFullScan(ledger);
    const submitted = ledger
      .slice(before)
      .filter(
        (entry) =>
          entry.command === "task_execute" && entry.args.kind === "aux-run",
      );
    assert.ok(submitted.length <= 1, "一次界面操作不得重复提交任务");
    if (submitted[0]?.taskId) {
      assert.equal(submitted[0].args.args.command, command);
      return waitTask(submitted[0].taskId, run);
    }
    await delay(100);
  }
  throw Error("界面未提交 " + command);
}
async function selectHero(id) {
  const page = runtime.page;
  await page
    .locator(".asset-tool-category-nav button")
    .filter({ has: page.locator("span").filter({ hasText: /^角色$/ }) })
    .click();
  await page.locator('.asset-tool-results[aria-busy="false"]').waitFor();
  await page
    .locator(".asset-tool-filter-group label")
    .filter({ has: page.locator("span").filter({ hasText: /^大立绘$/ }) })
    .getByRole("checkbox")
    .check();
  const entities = page
    .locator("details.asset-tool-filter-group")
    .filter({ has: page.locator("summary").filter({ hasText: "角色与对象" }) });
  if ((await entities.getAttribute("open")) === null)
    await entities.locator("summary").click();
  await page.getByRole("textbox", { name: "查找角色与对象" }).fill(id);
  await entities
    .locator("label")
    .filter({
      has: page
        .locator("span")
        .filter({ hasText: new RegExp("(?:^|\\D)" + id + "$") }),
    })
    .getByRole("checkbox")
    .check();
  await page.locator('.asset-tool-results[aria-busy="false"]').waitFor();
}
async function query(value) {
  return runtime.call("asset_workbench_query", {
    query: { ...value, limit: 200 },
  });
}
function pending(rows, count) {
  assert.equal(rows.length, count);
  assert.ok(
    rows.every(
      (row) => row.status === "pending" && !row.imagePath && !row.sha256,
    ),
  );
}
async function start(name) {
  const directory = path.join(output, name);
  const copied = copyVerifiedBuild(directory);
  const data = path.join(copied.appDir, "data"),
    assets = path.join(data, "assets");
  assert.ok(!existsSync(data), "每个场景必须从全新空 data 开始");
  mkdirSync(data);
  const settings = {
    updateAutoCheck: false,
    monitorDirectories: false,
    previewDownloadPrompt: false,
    modimgPath: modimg,
  };
  if (process.env.APMM_ASSET_LOCALLOW) {
    settings.pluginPlatform = "CN_STEAM";
    settings.pluginDirectories = {
      CN_STEAM: {
        root: game,
        locallow: path.resolve(process.env.APMM_ASSET_LOCALLOW),
      },
    };
  }
  writeFileSync(
    path.join(data, "library.json"),
    JSON.stringify({ version: 1, heroes: {}, monsters: {}, settings }),
  );
  const run = {
    name,
    directory,
    data,
    assets,
    tasks: [],
    calls: [],
    checks: [],
  };
  runs.push(run);
  runtime = await launchIsolated(
    copied.appDir,
    path.join(directory, "session"),
  );
  runtime.page.on("pageerror", (error) => errors.push(String(error)));
  auditRequests(runtime.page, run.calls);
  assert.equal(
    (await runtime.call("workspace_snapshot")).version,
    copied.build.version,
  );
  assert.ok(same(await runtime.call("get_data_dir"), data));
  assert.ok(
    !(await runtime.call("tasks_list")).some((task) => task.kind === "aux-run"),
    "首次连接前也不得存在资产扫描或提取任务",
  );
  assert.equal((await runtime.call("asset_workbench_check")).supported, false);
  assert.ok(!existsSync(path.join(assets, "workbench/index.json")));
  await waitTask(
    await runtime.call("task_execute", {
      kind: "aux-install",
      title: "范围原生验收：安装本轮签名插件",
      args: { path: plugin.zip },
    }),
    run,
  );
  assert.equal(
    (await runtime.call("auxiliary_status")).version,
    plugin.version,
  );
  // 重载只刷新正常界面状态；请求监听跨重载保留，不篡改插件或查询结果。
  await runtime.page.reload();
  const welcome = runtime.page.getByRole("button", {
    name: "先进入工作区",
    exact: true,
  });
  await welcome.waitFor();
  await welcome.click();
  const check = await runtime.call("asset_workbench_check");
  assert.equal(check.supported, true);
  assert.equal(check.scopedExtraction, true);
  const first = await query(query101);
  assert.equal(first.coverage, "none");
  assert.equal(first.total, 0);
  assert.ok(
    first.facets.categories.some(
      (row) => row.key === "heroes" && row.count === 0,
    ),
  );
  assert.ok(
    first.facets.sections.some(
      (row) =>
        row.key === "card" && row.category === "heroes" && row.count === 0,
    ),
  );
  assert.ok(
    first.facets.entities.some(
      (row) => row.id === "101" && row.category === "heroes" && row.count === 0,
    ),
  );
  assert.ok(!existsSync(path.join(assets, "workbench/index.json")));
  await runtime.page
    .locator(".nav-item")
    .filter({ hasText: "APMM 资产工具" })
    .first()
    .click();
  await runtime.page.locator(".asset-tool-workbench").waitFor();
  await selectHero("101");
  await runtime.page.waitForFunction(() =>
    [...document.querySelectorAll(".asset-tool-header-actions button")].some(
      (button) =>
        button.textContent.trim() === "加载所选范围" && !button.disabled,
    ),
  );
  assert.ok(
    await runtime.page
      .locator(".asset-tool-header-actions")
      .getByRole("button", { name: "加载所选范围", exact: true })
      .isEnabled(),
  );
  assert.ok(
    await runtime.page
      .getByRole("button", { name: "提取所选范围", exact: true })
      .isEnabled(),
  );
  assert.ok(
    !(await calls()).some(
      (entry) =>
        entry.command === "task_execute" && entry.args.kind === "aux-run",
    ),
  );
  await runtime.page.screenshot({
    path: path.join(directory, "initial-static-facets.png"),
  });
  run.checks.push(
    "空 data 的真实签名安装、none coverage、零计数静态方向与界面选择",
  );
  return run;
}
async function stop(run) {
  if (!runtime) return;
  try {
    noFullScan(run.calls);
    await runtime.page.screenshot({
      path: path.join(run.directory, "last-state.png"),
    });
  } finally {
    await runtime.stop();
    assert.notEqual(runtime.child.exitCode, null);
    runtime = undefined;
  }
}
try {
  const prepared = await start("prepare-first");
  const result = await uiTask("prepare-selection", prepared, () =>
    runtime.page
      .locator(".asset-tool-header-actions")
      .getByRole("button", { name: "加载所选范围", exact: true })
      .click(),
  );
  assert.equal(result.status, "ok");
  assert.equal(result.matched, 5);
  const listing = await query(query101);
  assert.equal(listing.coverage, "scoped");
  pending(listing.items, 5);
  assert.equal(
    files(prepared.assets).filter((file) => file.toLowerCase().endsWith(".png"))
      .length,
    0,
  );
  prepared.checks.push("真实按钮 prepare-selection 完成五项 pending，没有 PNG");
  await stop(prepared);

  const extracted = await start("extract-first");
  const direct = await uiTask("extract-scope", extracted, () =>
    runtime.page
      .getByRole("button", { name: "提取所选范围", exact: true })
      .click(),
  );
  assert.equal(direct.status, "ok");
  assert.equal(direct.processed, 5);
  assert.equal(direct.extracted, 5);
  assert.equal(direct.reused, 0);
  const ready = await query(query101);
  assert.equal(ready.coverage, "scoped");
  assert.equal(ready.total, 5);
  assert.equal(ready.catalogFingerprint, baseline.catalogFingerprint);
  extracted.images = ready.items.map((row) => {
    const expectedRow = expectedFiles.find(
      (item) => item.id === row.id && item.name === row.name,
    );
    assert.ok(expectedRow);
    assert.equal(row.status, "ready");
    const info = rgba(within(row.imagePath, extracted.assets));
    assert.deepEqual(info, {
      width: expectedRow.width,
      height: expectedRow.height,
      mode: "RGBA",
      sha256: expectedRow.sha256,
    });
    assert.equal(info.sha256, row.sha256);
    assert.deepEqual([row.width, row.height], [info.width, info.height]);
    return { id: row.id, name: row.name, ...info };
  });
  assert.equal(extracted.images.length, 5);
  assert.equal(
    files(extracted.assets).filter((file) =>
      file.toLowerCase().endsWith(".png"),
    ).length,
    5,
  );
  extracted.checks.push(
    "新实例直接 extract-scope；五张 RGBA 尺寸与基准 PNG 摘要一致",
  );

  await runtime.page
    .getByRole("button", { name: "加入清单", exact: true })
    .click();
  await selectHero("102");
  const second = await uiTask("prepare-selection", extracted, async () => {
    // 已加入范围优先于浏览条件，先清空清单以明确只加载角色102。
    await runtime.page
      .getByRole("button", { name: "清空", exact: true })
      .click();
    await runtime.page
      .locator(".asset-tool-header-actions")
      .getByRole("button", { name: "加载所选范围", exact: true })
      .click();
  });
  assert.ok(second.matched > 0);
  const extra = await query(query102);
  pending(extra.items, extra.total);
  assert.ok(extra.total > 0);
  const original = await query(query101);
  assert.deepEqual(
    original.items.map((row) => [row.id, row.status, row.sha256]).sort(),
    ready.items.map((row) => [row.id, row.status, row.sha256]).sort(),
  );
  for (const row of original.items)
    assert.equal(hash(row.imagePath), row.sha256);
  assert.equal(
    files(extracted.assets).filter((file) =>
      file.toLowerCase().endsWith(".png"),
    ).length,
    5,
  );
  extracted.checks.push(
    "追加角色102只准备新范围，原五项 ready 及 PNG 字节保持",
  );

  const scopes = [
    {
      id: "native-scope-combined",
      name: "角色101与102大立绘",
      query: query101,
      queries: [query101, query102],
    },
  ];
  const saved = await runtime.call("asset_workbench_scopes", { scopes });
  assert.deepEqual(await runtime.call("asset_workbench_scopes"), saved);
  const resolved = await runtime.call("asset_workbench_resolve", {
    scopes: saved,
  });
  assert.equal(resolved.ids.length, 5 + extra.total);
  const destination = path.join(extracted.directory, "exports");
  mkdirSync(destination);
  const exportTask = await runtime.call("task_execute", {
    kind: "aux-export",
    title: "已就绪五张原图导出",
    args: {
      ids: ready.items.map((row) => row.id),
      catalogFingerprint: ready.catalogFingerprint,
      destination,
      includeAtlases: false,
    },
  });
  const exported = await waitTask(exportTask, extracted);
  assert.equal(exported.status, "ok");
  assert.equal(exported.exported, 5);
  within(exported.destination, destination);
  for (const file of exported.files)
    assert.equal(
      hash(
        within(
          path.resolve(exported.destination, file.file),
          exported.destination,
        ),
      ),
      file.sha256,
    );
  extracted.checks.push(
    "真实 IPC 保存组合条件并解析并集；已有五张原图导出到本轮B盘",
  );
  assert.equal(hash(referenceIndex), baselineHash);
  await stop(extracted);
  assert.deepEqual(errors, []);
  checks.push(...runs.flatMap((run) => run.checks));
} catch (error) {
  errors.push(error.stack || String(error));
  process.exitCode = 1;
} finally {
  if (runtime)
    await stop(runs.at(-1)).catch((error) => {
      errors.push(String(error));
      process.exitCode = 1;
    });
  if (existsSync(output)) {
    const report = {
      passed: errors.length === 0,
      output,
      version: build.version,
      pluginVersion: plugin.version,
      buildReport: required("APMM_BUILD_REPORT"),
      pluginReport: required("APMM_PLUGIN_BUILD_REPORT"),
      pluginSha256: plugin.sha256,
      reference,
      baselineHash,
      checks,
      runs,
      errors,
      beforeSpace,
      afterSpace: space(),
      outputBytes: files(output).reduce(
        (sum, file) => sum + lstatSync(file).size,
        0,
      ),
      limitation:
        "IPC日志证明未提交scan/sync；包访问闭包由独立插件实际来源回归验证，不以此原生脚本推断未观测的文件读取。",
    };
    writeFileSync(
      path.join(output, "report.json"),
      JSON.stringify(report, null, 2),
    );
    console.log(
      JSON.stringify(
        { passed: report.passed, output, checks, errors },
        null,
        2,
      ),
    );
  }
}
