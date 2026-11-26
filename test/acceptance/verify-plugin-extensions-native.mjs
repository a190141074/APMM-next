/** 在独立 Windows 桌面和便携发行副本中验收第三方插件。 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { cpSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";

const sourceRoot = path.resolve(import.meta.dirname, "../..");
const version = readFileSync(path.join(sourceRoot, "VERSION"), "utf8").trim();
const {
  APMM_BUILD_REPORT: buildReport,
  APMM_BACKGROUND_LAUNCHER: launcher,
  APMM_TEST_PYTHON: python,
  APMM_ASSET_TOOL_ZIP: assetToolZip,
} = process.env;
assert.ok(
  buildReport && launcher && python,
  "请配置本轮构建报告、独立桌面启动器和 Python",
);
const build = JSON.parse(readFileSync(buildReport, "utf8"));
assert.equal(build.version, version, "必须使用当前应用版本的发行构建");
assert.ok(
  build.sourceInputs?.length && build.files?.length,
  "构建报告缺少摘要",
);

const work = path.resolve(process.env.APMM_WORK_DIR || "B:/APMM-next-work");
const output = path.join(work, "plugin-extensions-native", randomUUID());
assert.ok(
  output.toLowerCase().startsWith("b:\\apmm-next-work\\"),
  "验收只能写入 B 盘工作区",
);
const digest = (file) =>
  createHash("sha256").update(readFileSync(file)).digest("hex");
for (const input of build.sourceInputs) {
  assert.equal(
    digest(path.join(sourceRoot, input.path)),
    input.sha256,
    input.path,
  );
}
const appDir = path.join(output, "app");
mkdirSync(output, { recursive: true });
cpSync(build.payload, appDir, { recursive: true });
for (const file of build.files)
  assert.equal(digest(path.join(appDir, file.path)), file.sha256, file.path);

const data = path.join(appDir, "data");
mkdirSync(data, { recursive: true });
writeFileSync(
  path.join(data, "library.json"),
  JSON.stringify({
    version: 1,
    settings: {
      updateAutoCheck: false,
      previewDownloadPrompt: false,
      monitorDirectories: false,
    },
    heroes: {},
    monsters: {},
  }),
);
// 本用例使用空白库验证插件；标记迁移完成以跳过独立的首次启动引导。
writeFileSync(path.join(data, "migration.json"), "{}");

const first = path.join(output, "studio.example-notes.apmm-plugin.json");
const upgrade = path.join(
  output,
  "studio.example-notes-1.1.0.apmm-plugin.json",
);
const invalid = path.join(
  output,
  "studio.example-notes-invalid.apmm-plugin.json",
);
cpSync(
  path.join(
    sourceRoot,
    "../APMM-plugin-example-notes/studio.example-notes.apmm-plugin.json",
  ),
  first,
);
const manifest = JSON.parse(readFileSync(first, "utf8"));
const pluginTitle = "工作台便笺";
const updatedTitle = "工作台便笺新版";
const settingsTitle = "便笺设置";
const changedText = "重启后仍显示这条便笺。";
manifest.version = "1.1.0";
manifest.contributes.sidebar[0].title = updatedTitle;
writeFileSync(upgrade, JSON.stringify(manifest));
writeFileSync(invalid, JSON.stringify({ ...manifest, apiVersion: 999 }));

const checks = [],
  errors = [];
let browser,
  page,
  child,
  exited,
  passed = false;

async function stop() {
  await browser?.close().catch(() => {});
  browser = undefined;
  page = undefined;
  if (child?.pid && child.exitCode === null) child.stdin.end("stop\n");
  await exited;
  child = undefined;
  exited = undefined;
}

async function start(run) {
  const port = await new Promise((resolve, reject) => {
    const server = createServer().once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const value = server.address().port;
      server.close(() => resolve(value));
    });
  });
  child = spawn(
    python,
    [
      "-X",
      "utf8",
      launcher,
      path.join(appDir, "astral-mod-manager.exe"),
      path.join(output, "heartbeat-" + run + ".jsonl"),
    ],
    {
      cwd: appDir,
      windowsHide: true,
      stdio: ["pipe", "ignore", "pipe"],
      env: {
        ...process.env,
        APMM_WORK_DIR: work,
        TEMP: path.join(work, "temp"),
        TMP: path.join(work, "temp"),
        WEBVIEW2_USER_DATA_FOLDER: path.join(output, "webview-" + run),
        WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
          "--remote-debugging-port=" + port,
      },
    },
  );
  child.stderr.on("data", (bytes) => process.stderr.write(bytes));
  exited = new Promise((resolve) => {
    child.once("exit", resolve);
    child.once("error", (error) => resolve(error.message));
  });
  browser = await Promise.race([
    exited.then((code) => {
      throw Error("独立桌面启动器提前退出：" + code);
    }),
    (async () => {
      for (let attempt = 0; attempt < 120; attempt++) {
        try {
          return await chromium.connectOverCDP("http://127.0.0.1:" + port, {
            timeout: 1000,
          });
        } catch {
          await delay(250);
        }
      }
      throw Error("隔离 WebView2 调试端口没有就绪");
    })(),
  ]);
  for (let attempt = 0; attempt < 120 && !page; attempt++) {
    for (const candidate of browser
      .contexts()
      .flatMap((context) => context.pages())) {
      if (
        await candidate
          .evaluate(() => !!window.__TAURI_INTERNALS__)
          .catch(() => false)
      ) {
        page = candidate;
        break;
      }
    }
    if (!page) await delay(250);
  }
  assert.ok(page, "没有找到发行版应用窗口");
  page.on("pageerror", (error) => errors.push(error.message));
  assert.equal(path.resolve(await call("get_data_dir")), data);
  await sidebar("插件市场").waitFor();
  const welcome = page.getByRole("button", {
    name: "先进入工作区",
    exact: true,
  });
  if (await welcome.isVisible()) await welcome.click();
}

function call(command, args = {}) {
  return page.evaluate(
    ({ command, args }) => window.__TAURI_INTERNALS__.invoke(command, args),
    { command, args },
  );
}

function sidebar(title) {
  return page.locator('.nav-item[title="' + title + '"]');
}

async function market() {
  await sidebar("插件市场").click();
  await page.getByRole("heading", { name: "插件市场", exact: true }).waitFor();
}

async function pickFile(file, button) {
  // 只替代系统文件选择器的返回值，安装仍通过实际页面和 Rust 命令。
  await page.evaluate((file) => {
    const originalFetch = window.fetch;
    const dialog = window.__TAURI_INTERNALS__.convertFileSrc(
      "plugin:dialog|open",
      "ipc",
    );
    window.__extensionPickerCalls = 0;
    window.fetch = (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url !== dialog) return originalFetch.call(window, input, init);
      window.fetch = originalFetch;
      window.__extensionPickerCalls++;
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
  await page.waitForFunction(() => window.__extensionPickerCalls === 1);
}

function selectManifest(file) {
  return pickFile(
    file,
    page.getByRole("button", { name: "导入插件清单", exact: true }),
  );
}

async function editNotes() {
  await sidebar("设置").click();
  await page.getByRole("tab", { name: settingsTitle, exact: true }).click();
  const field = page.getByRole("textbox", { name: "便笺内容", exact: true });
  assert.equal(await field.inputValue(), "先核对原图，再应用替换。");
  await field.fill(changedText);
  await field.press("Tab");
  const save = page.getByRole("button", { name: /^(保存|保存设置)$/ });
  if (await save.isVisible()) await save.click();
  await page.waitForFunction(
    async ({ id, value }) => {
      const settings = await window.__TAURI_INTERNALS__.invoke(
        "extension_settings",
        { id },
      );
      return settings.message === value;
    },
    { id: manifest.id, value: changedText },
  );
}

async function seeNotes(title, value) {
  await sidebar(title).click();
  await page.getByRole("heading", { name: title, exact: true }).waitFor();
  await page.getByText(value, { exact: true }).waitFor();
}

async function checkAssetTool() {
  const title = "APMM 资产工具";
  const nav = sidebar(title);
  const heading = page.getByRole("heading", { name: title, exact: true });
  const assetCard = page
    .locator(".plugin-market-card")
    .filter({ has: heading });
  const settings = page.getByRole("tab", { name: "资产工具", exact: true });
  await nav.waitFor({ state: "detached" });
  await market();
  await pickFile(
    assetToolZip,
    assetCard.getByRole("button", { name: "本地 ZIP", exact: true }),
  );
  const taskId = await page
    .waitForFunction(
      async () => {
        const tasks = await window.__TAURI_INTERNALS__.invoke("tasks_list");
        return (
          tasks.find(
            ({ kind, status }) =>
              kind === "aux-install" && ["queued", "running"].includes(status),
          )?.id ?? null
        );
      },
      null,
      { timeout: 30_000 },
    )
    .then((handle) => handle.jsonValue());
  assert.ok(taskId, "资产工具离线安装没有创建后台任务");
  let task;
  for (let attempt = 0; attempt < 1800; attempt++) {
    task = (await call("tasks_list")).find(({ id }) => id === taskId);
    if (task && !["queued", "running"].includes(task.status)) break;
    await delay(100);
  }
  assert.equal(task?.status, "completed", JSON.stringify(task));
  await nav.waitFor();
  assert.equal(
    await assetCard.getByRole("button", { name: /开始提取|检查资源/ }).count(),
    0,
  );
  assert.equal(await assetCard.getByText(/提取范围|工具操作与管理/).count(), 0);
  await nav.click();
  await heading.waitFor();
  await page.getByRole("button", { name: "开始提取", exact: true }).waitFor();
  await page.getByRole("button", { name: "检查资源", exact: true }).waitFor();
  const extractScope = page.getByRole("combobox", {
    name: "提取范围",
    exact: true,
  });
  assert.equal(await extractScope.innerText(), "全部资源");
  await sidebar("设置").click();
  await settings.click();
  const defaultScope = page.getByRole("combobox", {
    name: "默认提取范围",
    exact: true,
  });
  assert.equal(await defaultScope.innerText(), "全部资源");
  await defaultScope.click();
  await page.getByRole("option", { name: "全部卡面", exact: true }).click();
  await nav.click();
  assert.equal(await extractScope.innerText(), "全部卡面");
  await market();
  await assetCard
    .getByRole("button", { name: "卸载工具", exact: true })
    .click();
  await page.getByRole("button", { name: "确认卸载", exact: true }).click();
  await nav.waitFor({ state: "detached" });
  assert.equal((await call("auxiliary_status")).installed, false);
  await sidebar("设置").click();
  await settings.waitFor({ state: "detached" });
  checks.push("受信资产工具真实安装后独立显示操作与设置，卸载撤下两个入口");
}

try {
  await start(1);
  await sidebar(pluginTitle).waitFor({ state: "detached" });
  await market();
  await selectManifest(first);
  await sidebar(pluginTitle).waitFor();
  const card = () =>
    page.locator(".plugin-market-card").filter({
      has: page.getByRole("heading", { name: pluginTitle, exact: true }),
    });
  await card().waitFor();
  assert.equal(await card().getByText("便笺内容", { exact: true }).count(), 0);
  assert.equal(await card().getByText("当前便笺", { exact: true }).count(), 0);
  await seeNotes(pluginTitle, "先核对原图，再应用替换。");
  await editNotes();
  await seeNotes(pluginTitle, changedText);
  checks.push(
    "导入示例后出现侧栏与设置入口，设置更新后侧栏读取保存值，市场只显示插件资料和管理操作",
  );

  await stop();
  await start(2);
  await seeNotes(pluginTitle, changedText);
  await market();
  await selectManifest(upgrade);
  await sidebar(updatedTitle).waitFor();
  await sidebar(pluginTitle).waitFor({ state: "detached" });
  await seeNotes(updatedTitle, changedText);
  checks.push("重新启动后保留设置，同标识升级刷新页面并沿用保存值");

  await market();
  await selectManifest(invalid);
  await page
    .getByRole("status")
    .filter({ hasText: "仅支持插件 API 1" })
    .waitFor();
  await sidebar(updatedTitle).waitFor();
  assert.equal(
    (await call("extension_list")).find(({ id }) => id === manifest.id)
      ?.version,
    "1.1.0",
  );
  await card().getByRole("button", { name: "卸载插件", exact: true }).click();
  await page.getByRole("button", { name: "确认卸载", exact: true }).click();
  await sidebar(updatedTitle).waitFor({ state: "detached" });
  await sidebar("设置").click();
  await page
    .getByRole("tab", { name: settingsTitle, exact: true })
    .waitFor({ state: "detached" });
  await market();
  await selectManifest(upgrade);
  await seeNotes(updatedTitle, changedText);
  checks.push("拒绝未知接口版本，卸载撤下入口，同标识重新安装还能读取原设置");

  await stop();
  const settingsFile = path.join(
    data,
    "auxiliary/extensions/settings",
    manifest.id + ".json",
  );
  // 仅损坏本轮隔离副本的设置，验证真实页面能够恢复并保存。
  writeFileSync(settingsFile, "{ invalid json");
  await start(3);
  await seeNotes(updatedTitle, "先核对原图，再应用替换。");
  await editNotes();
  assert.equal(
    JSON.parse(readFileSync(settingsFile, "utf8")).message,
    changedText,
  );
  await stop();
  await start(4);
  await seeNotes(updatedTitle, changedText);
  checks.push("设置 JSON 损坏后页面回退默认值，可保存修复并在重启后保留");
  if (assetToolZip) await checkAssetTool();
  assert.deepEqual(errors, []);
  passed = true;
} catch (error) {
  errors.push(error.stack || String(error));
  throw error;
} finally {
  if (page && !page.isClosed()) {
    await page
      .screenshot({ path: path.join(output, "last-state.png") })
      .catch(() => {});
  }
  writeFileSync(
    path.join(output, "report.json"),
    JSON.stringify({ passed, version, output, checks, errors }, null, 2),
  );
  await stop();
}

console.log(JSON.stringify({ passed, output, checks, errors }, null, 2));
