/** 使用独立 Windows 桌面和全新便携副本验收预设、作者及包选择；游戏目录仅为 B 盘夹具。 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  createFixture,
  fixturePng as png,
} from "./browser-comments-native-fixture.mjs";
import { chromium } from "playwright";
import { verifyNativeAuthor } from "./browser-comments-native-author.mjs";

const source = path.resolve(import.meta.dirname, "../..");
const version = readFileSync(path.join(source, "VERSION"), "utf8").trim();
const {
  APMM_BUILD_REPORT: report,
  APMM_BACKGROUND_LAUNCHER: launcher,
  APMM_TEST_PYTHON: python,
} = process.env;
assert.ok(
  report && launcher && python,
  "请指定本轮构建报告、已验证的独立桌面启动器及 Python",
);
const build = JSON.parse(readFileSync(report, "utf8"));
assert.equal(build.version, version, "必须使用当前版本构建");
assert.ok(
  build.sourceInputs?.length && build.files?.length,
  "构建报告缺少输入及发行摘要",
);
const digest = (file) =>
  createHash("sha256").update(readFileSync(file)).digest("hex");
for (const input of build.sourceInputs)
  assert.equal(digest(path.join(source, input.path)), input.sha256, input.path);
const work = path.resolve(process.env.APMM_WORK_DIR || "B:/APMM-next-work");
const output = path.join(work, "browser-comments-native", randomUUID());
assert.ok(
  output.toLowerCase().startsWith("b:\\apmm-next-work\\"),
  "原生验收仅允许 B 盘新目录",
);
const appDir = path.join(output, "app"),
  data = path.join(appDir, "data");
mkdirSync(output, { recursive: true });
cpSync(build.payload, appDir, { recursive: true });
for (const file of build.files) {
  assert.equal(
    readFileSync(path.join(appDir, file.path)).length,
    file.bytes,
    file.path,
  );
  assert.equal(digest(path.join(appDir, file.path)), file.sha256, file.path);
}
if (existsSync(path.join(appDir, "installation.json")))
  assert.notEqual(
    JSON.parse(readFileSync(path.join(appDir, "installation.json"), "utf8"))
      .kind,
    "msi",
    "不得使用用户级数据目录的 MSI 副本",
  );
const { game, files, canonical, gameState, beforeGame } = createFixture(
  appDir,
  output,
);
const checks = [],
  errors = [];
let child,
  exited,
  browser,
  page,
  passed = false;

async function stop() {
  await browser?.close().catch(() => {});
  if (child?.pid && child.exitCode === null) child.stdin.end("stop\n");
  // 启动器接到输入后只终止本轮副本并关闭独立桌面，不能影响其它应用进程。
  if (exited)
    await Promise.race([
      exited,
      delay(10_000).then(() => {
        throw Error("独立桌面启动器未结束");
      }),
    ]);
}
async function start() {
  const port = await new Promise((resolve, reject) => {
    const server = createServer().once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
  child = spawn(
    python,
    [
      "-X",
      "utf8",
      "-B",
      launcher,
      path.join(appDir, "astral-mod-manager.exe"),
      path.join(output, "heartbeat.jsonl"),
    ],
    {
      cwd: appDir,
      windowsHide: true,
      stdio: ["pipe", "ignore", "pipe"],
      env: {
        ...process.env,
        APMM_WORK_DIR: work,
        TEMP: path.join(output, "temp"),
        TMP: path.join(output, "temp"),
        WEBVIEW2_USER_DATA_FOLDER: path.join(output, "webview"),
        WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
      },
    },
  );
  child.stderr.on("data", (bytes) => process.stderr.write(bytes));
  let launchError;
  child.once("error", (error) => {
    launchError = error;
  });
  exited = new Promise((resolve) => {
    child.once("exit", resolve);
    child.once("error", (error) => resolve(error.message));
  });
  for (let attempt = 0; attempt < 120 && !browser; attempt++) {
    if (launchError) throw launchError;
    if (child.exitCode !== null) throw Error("独立桌面启动器提前退出");
    try {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, {
        timeout: 1000,
      });
    } catch {
      await delay(250);
    }
  }
  assert.ok(browser, "隔离 WebView2 调试端口未就绪");
  for (let attempt = 0; attempt < 120 && !page; attempt++) {
    for (const candidate of browser
      .contexts()
      .flatMap((context) => context.pages()))
      if (
        await candidate
          .evaluate(() => !!window.__TAURI_INTERNALS__)
          .catch(() => false)
      ) {
        page = candidate;
        break;
      }
    if (!page) await delay(250);
  }
  assert.ok(page, "没有找到已注入原生 IPC 的发行页面");
  page.on("pageerror", (error) => errors.push(error.message));
  assert.equal(path.resolve(await call("get_data_dir")), data);
  assert.equal((await call("workspace_snapshot")).version, version);
  const welcome = page.getByRole("button", {
    name: "先进入工作区",
    exact: true,
  });
  await nav("预设").waitFor();
  await welcome.waitFor({ timeout: 5_000 }).catch(() => {});
  if (await welcome.isVisible()) {
    await welcome.click();
    await welcome.waitFor({ state: "detached" });
  }
}
function call(command, args = {}) {
  return page.evaluate(
    ({ command, args }) => window.__TAURI_INTERNALS__.invoke(command, args),
    { command, args },
  );
}
function nav(title) {
  return page.locator(`.nav-item[title="${title}"]`);
}
async function completed(id, expected = "completed") {
  for (let attempt = 0; attempt < 600; attempt++) {
    const task = (await call("tasks_list")).find((row) => row.id === id);
    if (task && !["queued", "running"].includes(task.status)) {
      assert.equal(task.status, expected, JSON.stringify(task));
      return task;
    }
    await delay(100);
  }
  throw Error("定向任务超时：" + id);
}
async function task(kind, args, expected) {
  const id = await call("task_execute", {
    kind,
    title: "原生定向验收：" + kind,
    args,
  });
  return completed(id, expected);
}
async function pick(file, button) {
  // 仅替换系统选择器返回值；页面和后续 Rust 调用仍使用真实实现。
  await page.evaluate((file) => {
    const original = window.fetch,
      url = window.__TAURI_INTERNALS__.convertFileSrc(
        "plugin:dialog|open",
        "ipc",
      );
    window.__nativePickerCalls = 0;
    window.fetch = (input, init) => {
      const requested = input instanceof Request ? input.url : String(input);
      if (requested !== url) return original.call(window, input, init);
      window.fetch = original;
      window.__nativePickerCalls++;
      return Promise.resolve(
        new Response(JSON.stringify([file]), {
          headers: {
            "Content-Type": "application/json",
            "Tauri-Response": "ok",
          },
        }),
      );
    };
  }, file);
  await button.click();
  await page.waitForFunction(() => window.__nativePickerCalls === 1);
}
async function imageReady(selector) {
  await page.waitForFunction((selector) => {
    const image = document.querySelector(selector);
    return image?.complete && image.naturalWidth > 0;
  }, selector);
}
async function packagePage(label, selectedFile) {
  await page.locator(".package-menu > summary").click();
  const choice = page
    .locator(".package-menu")
    .getByRole("button", { name: new RegExp(label) });
  if (selectedFile) await pick(selectedFile, choice);
  else await choice.click();
  await page
    .getByRole("dialog", {
      name: label === "导出加密包" ? "导出 Mod 包" : "导入审查会话",
      exact: true,
    })
    .waitFor();
}
/** 等待异步识别完成后再核对树内容，不把按钮点击完成当作 IPC 和渲染完成。 */
async function selectionReady(selector, count) {
  await page.locator(selector).waitFor();
  await page
    .locator(`${selector} .selection-tree-file`)
    .nth(count - 1)
    .waitFor();
  assert.equal(
    await page.locator(`${selector} .selection-tree-file`).count(),
    count,
  );
}
async function closeDialog(title) {
  const dialog = page.getByRole("dialog", { name: title, exact: true });
  await dialog.getByRole("button", { name: "关闭", exact: true }).click();
  await dialog.waitFor({ state: "detached" });
}

try {
  mkdirSync(path.join(output, "temp"), { recursive: true });
  await start();
  const snapshot = await call("workspace_snapshot");
  const record = snapshot.resources.find(
    (resource) => resource.canonical === canonical,
  );
  assert.equal(record.files.length, 128, "夹具必须保留同槽位 128 个候选");
  const slot = {
    category: "cards",
    heroId: "10007",
    sectionKey: "hand_card",
    canonical,
  };
  const beforePresets = snapshot.settings.presets.length;

  await nav("预设").click();
  await page.getByRole("button", { name: "创建预设", exact: true }).click();
  await page
    .getByRole("textbox", { name: "预设名称", exact: true })
    .fill("128 候选原生捕获");
  await page.getByRole("button", { name: "保存当前搭配", exact: true }).click();
  const created = await page
    .waitForFunction(async () => {
      const tasks = await window.__TAURI_INTERNALS__.invoke("tasks_list");
      return tasks.find((row) => row.kind === "preset-create")?.id;
    })
    .then((handle) => handle.jsonValue());
  const saved = await completed(created);
  assert.equal(
    saved.result.items.find((item) => item.canonical === canonical).hash,
    files[0].hash,
  );
  assert.equal(
    (await call("workspace_snapshot")).settings.presets.length,
    beforePresets + 1,
  );
  assert.deepEqual(gameState(), beforeGame);
  checks.push(
    "预设页面提交真实 preset-create 任务；128 同槽候选保留，搭配捕获唯一实际文件",
  );

  const candidates = await call("package_export_candidates");
  const selected = candidates
    .filter((row) => row.canonical === canonical)
    .slice(0, 2)
    .map(({ category, entityId, sectionKey, canonical, hash }) => ({
      category,
      entityId,
      sectionKey,
      canonical,
      hash,
    }));
  assert.equal(selected.length, 2);
  // 高强度本地导出占据任务串行通道，以便确定性取消排队预设；不使用网络或游戏写入。
  const exporting = await call("task_execute", {
    kind: "package-export",
    title: "原生包导出",
    args: {
      destination: path.join(output, "candidates.apmod"),
      password: "native-fixture-password",
      items: selected,
      kdfProfile: "high",
      includeApplicationState: false,
      maxVolumeBytes: 16 * 1024 * 1024,
    },
  });
  const cancelled = await call("task_execute", {
    kind: "preset-create",
    title: "取消预设",
    args: { name: "不得保存", scope: "local", selected: [slot] },
  });
  await call("task_cancel", { id: cancelled });
  const exported = (await completed(exporting)).result;
  await completed(cancelled, "cancelled");
  const packageFile = exported.volumes?.[0] || exported.path;
  assert.ok(existsSync(packageFile), "必须读取实际导出结果路径");
  assert.equal(
    (await call("workspace_snapshot")).settings.presets.length,
    beforePresets + 1,
  );
  checks.push("取消排队预设不落盘；导出真实双候选 APMod 并核对返回产物");

  const conflict = path.join(game, `${canonical}_02.png`);
  writeFileSync(conflict, png(1));
  const failed = await task(
    "preset-create",
    { name: "冲突不得保存", scope: "local", selected: [slot] },
    "failed",
  );
  assert.match(failed.message, /多个文件|冲突/);
  assert.equal(
    (await call("workspace_snapshot")).settings.presets.length,
    beforePresets + 1,
  );
  renameSync(conflict, path.join(output, "conflict-fixture.png"));
  assert.deepEqual(gameState(), beforeGame);
  checks.push("真实游戏夹具同槽冲突拒绝保存预设，未产生半份记录");

  const sharedRecord = snapshot.resources.find(
    (resource) => resource.canonical === "UT_HandCard_10008",
  );
  assert.equal(
    sharedRecord.files[0].path,
    record.files.find((file) => file.hash === sharedRecord.files[0].hash).path,
  );
  checks.push(await verifyNativeAuthor(call, record, sharedRecord, output));

  await nav("投稿").click();
  await page.getByRole("button", { name: "新建作品", exact: true }).click();
  await page.getByRole("button", { name: "从本地库选择", exact: true }).click();
  const libraryTree = page.locator(".author-library-tree");
  await selectionReady(".author-library-tree", 129);
  await imageReady(".author-library-tree img");
  await libraryTree
    .getByRole("checkbox", { name: "选择 UT_HandCard_10008.png", exact: true })
    .check();
  assert.equal(
    await libraryTree.locator(".selection-tree-file input:checked").count(),
    1,
  );
  await page.getByRole("button", { name: "添加所选资源", exact: true }).click();
  // 按页面操作的完成状态验收，点击后 Rust 文件读取和草稿提交仍可能在后台进行。
  await libraryTree.waitFor({ state: "detached" });
  await page
    .locator(".author-file")
    .filter({ hasText: "UT_HandCard_10008.png" })
    .waitFor();
  const uiDraft = (await call("author_state")).drafts[0];
  assert.deepEqual(
    uiDraft.files.map((file) => file.canonical),
    ["UT_HandCard_10008"],
  );
  await page.getByRole("button", { name: "移除", exact: true }).click();
  await page.locator(".author-file").waitFor({ state: "detached" });
  await page.getByRole("button", { name: "返回草稿", exact: true }).click();
  await page.getByRole("button", { name: "删除", exact: true }).click();
  await page.getByRole("button", { name: "删除草稿", exact: true }).click();
  await page.getByText("暂无草稿", { exact: true }).waitFor();
  assert.equal((await call("author_state")).drafts.length, 0);
  checks.push(
    "真实作者页面能删除自动创建空草稿，库选择显示完整树形与已解码缩略图",
  );

  await packagePage("导出加密包");
  await page.getByRole("button", { name: "下一步", exact: true }).click();
  await selectionReady(".package-tree", 129);
  await imageReady(".package-tree img");
  await closeDialog("导出 Mod 包");
  const begin = await call("package_import_queue_begin");
  await call("package_import_queue_add", {
    args: {
      queueId: begin.queueId,
      path: packageFile,
      password: "native-fixture-password",
    },
  });
  const imported = await call("package_import_queue_preview", {
    args: { queueId: begin.queueId },
  });
  assert.equal(imported.files.length, 2);
  assert.match(
    await call("package_import_queue_preview_image", {
      args: { queueId: begin.queueId, itemId: imported.files[0].id },
    }),
    /^data:image\/png;base64,/,
  );
  await call("package_import_queue_cancel", {
    args: { queueId: begin.queueId },
  });
  await assert.rejects(
    call("package_import_queue_preview", { args: { queueId: begin.queueId } }),
    /不存在|过期/,
  );
  await packagePage("导入加密包", packageFile);
  await page.locator('input[type="password"]').fill("native-fixture-password");
  await page.getByRole("button", { name: "分析并保存", exact: true }).click();
  await selectionReady(".package-tree", 2);
  await imageReady(".package-tree img");
  const importReview = page.getByRole("dialog", {
    name: "导入审查会话",
    exact: true,
  });
  await importReview
    .getByRole("button", { name: "保留并关闭", exact: true })
    .click();
  await importReview.waitFor({ state: "detached" });
  assert.deepEqual(gameState(), beforeGame);
  assert.deepEqual(errors, []);
  checks.push(
    "发行页导入导出均展示候选树与实际解码图片；取消队列后预览不可继续，游戏夹具摘要不变",
  );
  passed = true;
} catch (error) {
  errors.push(error.stack || String(error));
  process.exitCode = 1;
} finally {
  await page
    ?.screenshot({ path: path.join(output, "last-state.png") })
    .catch(() => {});
  await stop().catch((error) => {
    errors.push(String(error));
    passed = false;
    process.exitCode = 1;
  });
  writeFileSync(
    path.join(output, "report.json"),
    JSON.stringify(
      {
        passed,
        version,
        buildReport: report,
        output,
        checks,
        errors,
        beforeGame,
        afterGame: gameState(),
      },
      null,
      2,
    ),
  );
}
console.log(JSON.stringify({ passed, output, checks, errors }, null, 2));
