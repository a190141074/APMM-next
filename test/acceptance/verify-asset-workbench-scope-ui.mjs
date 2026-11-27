// 空索引范围工作流的隔离浏览器验收；真实 PNG 只读，任务仅修改页内夹具。修改于 2026-11-28。
import { chromium } from "playwright";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";

const output = path.join(
  process.env.APMM_ASSET_UI_WORK ||
    "B:/APMM-next-work/asset-tools-integration-20261127/scope-ui",
  randomUUID(),
);
mkdirSync(output, { recursive: true });
const executablePath = [
  process.env.APMM_BROWSER_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
].find((file) => file && existsSync(file));
assert.ok(executablePath, "必须使用已有浏览器，不下载。");
const sources = {
  hero:
    process.env.APMM_ASSET_UI_HERO ||
    "D:/Steam/steamapps/common/Astral Party/8vJXn6CN/outimg/UT_Hero_Card_101_02.png",
  card:
    process.env.APMM_ASSET_UI_CARD ||
    "D:/Steam/steamapps/common/Astral Party/8vJXn6CN/outimg/UT_Hero_Card_102_03.png",
  cursor:
    process.env.APMM_ASSET_UI_CURSOR ||
    "D:/MOD/APMM-next/APMM-next/data/assets/outimg/cursor_up.png",
};
for (const source of Object.values(sources))
  assert.ok(existsSync(source), `缺少只读 PNG：${source}`);
const base = process.env.APMM_UI_URL || "http://127.0.0.1:1422/";
const cases = [],
  errors = [],
  layouts = [],
  imageRequests = [];
let page,
  passed = false;
const context = await chromium.launchPersistentContext(
  path.join(output, "profile"),
  { executablePath, headless: true, viewport: { width: 1366, height: 768 } },
);
await context.addInitScript(() => localStorage.clear());
await context.route("**/@vite/client", async (route) => {
  const response = await route.fetch();
  const source = await response.text();
  assert.ok(
    source.includes('case "full-reload":') && source.includes('case "update":'),
  );
  await route.fulfill({
    response,
    body: source
      .replace('case "full-reload":', 'case "full-reload": break;')
      .replace('case "update":', 'case "update": break;'),
  });
});
await context.route("**/__assetqa/*.png*", async (route) => {
  const url = new URL(route.request().url());
  const key = path.basename(url.pathname, ".png");
  assert.ok(sources[key], `未知 PNG 请求：${url.pathname}`);
  imageRequests.push({
    pathname: url.pathname,
    view: url.searchParams.get("assetView"),
    source: sources[key],
  });
  await route.fulfill({ path: sources[key], contentType: "image/png" });
});
const button = (name) => page.getByRole("button", { name, exact: true });
const headerLoad = () =>
  page
    .locator(".asset-tool-header-actions")
    .getByRole("button", { name: "加载所选范围", exact: true });
const cards = () => page.locator(".asset-tool-image-card");
async function commands() {
  return page.evaluate(() => structuredClone(window.__assetQa.calls));
}
async function noScan() {
  assert.equal(
    (await commands()).filter(
      (call) =>
        call.command.startsWith("task:") && call.args.command === "scan",
    ).length,
    0,
    "冷启动范围流程绝不能扫描全部图片",
  );
}
async function shot(name) {
  await page.screenshot({ path: path.join(output, `${name}.png`) });
}
async function inside(locator, label) {
  const box = await locator.boundingBox();
  const viewport = page.viewportSize();
  assert.ok(
    box &&
      box.x >= 0 &&
      box.y >= 0 &&
      box.x + box.width <= viewport.width + 1 &&
      box.y + box.height <= viewport.height + 1,
    `${label}超出视口：${JSON.stringify(box)}`,
  );
  return box;
}
async function layout(name) {
  await inside(headerLoad(), `${name}加载按钮`);
  await inside(button("提取所选范围"), `${name}提取按钮`);
  await inside(button("导出 PNG"), `${name}导出按钮`);
  const strip = await inside(
    page.locator(".asset-tool-task-strip"),
    `${name}完整任务栏`,
  );
  const main = await page.locator(".main-content").boundingBox();
  const panes = await page.locator(".asset-tool-panes").boundingBox();
  assert.ok(
    strip.y + strip.height <= main.y + main.height + 1,
    `${name}任务栏被裁切`,
  );
  assert.ok(panes.height >= 90, `${name}素材面板高度不足`);
  assert.equal(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth > innerWidth ||
        document.documentElement.scrollHeight > innerHeight,
    ),
    false,
    `${name}整页溢出`,
  );
  layouts.push({ name, viewport: page.viewportSize(), main, panes, strip });
}
async function openCold(width, height) {
  if (page) await page.close();
  page = await context.newPage();
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width, height });
  await page.goto(
    new URL("test/acceptance/asset-workbench-fixture.html?scopeCold=1", base)
      .href,
  );
  await page.getByText("先选择你需要的范围", { exact: true }).waitFor();
  await page
    .locator('.asset-tool-results[aria-busy="false"]')
    .waitFor({ state: "attached" });
  assert.equal(await cards().count(), 0);
  assert.equal(await headerLoad().isDisabled(), true);
  assert.equal(await button("提取所选范围").isDisabled(), true);
  assert.equal(
    (await commands()).filter((call) => call.command.startsWith("task:"))
      .length,
    0,
    "打开空清单不自动提交任务",
  );
  await page
    .getByText("尚未全量扫描", { exact: true })
    .waitFor({ state: "attached" });
}
async function pane(name) {
  const tabs = page.getByRole("group", { name: "工作台面板" });
  if (await tabs.isVisible())
    await tabs.getByRole("button", { name, exact: true }).click();
}
async function selectDirection(direction) {
  await pane("分类与范围");
  if (direction === "category") {
    await page
      .locator(".asset-tool-category-nav button")
      .filter({ hasText: /^角色\d*$/ })
      .click();
  } else if (direction === "part") {
    await page
      .locator(".asset-tool-checkbox-list label")
      .filter({ hasText: "大立绘" })
      .getByRole("checkbox")
      .check();
  } else {
    await page.locator("summary").filter({ hasText: "角色与对象" }).click();
    await page.getByRole("textbox", { name: "查找角色与对象" }).fill("101");
    await page
      .locator(".asset-tool-checkbox-list label")
      .filter({ hasText: "角色素材示例" })
      .getByRole("checkbox")
      .check();
  }
  await page
    .locator('.asset-tool-results[aria-busy="false"]')
    .waitFor({ state: "attached" });
  assert.equal(
    await headerLoad().isEnabled(),
    true,
    `${direction}允许空索引加载`,
  );
  assert.equal(
    await button("提取所选范围").isEnabled(),
    true,
    `${direction}允许空索引直接提取`,
  );
  await noScan();
}
function verifyQuery(query, direction) {
  assert.ok(query && Object.keys(query).length);
  if (direction === "category") assert.equal(query.category, "heroes");
  if (direction === "part") assert.deepEqual(query.sections, ["card"]);
  if (direction === "entity") assert.deepEqual(query.entityIds, ["101"]);
  assert.equal(query.offset, undefined);
  assert.equal(query.limit, undefined);
}
async function submit(command, direction) {
  if (command === "prepare-selection") await headerLoad().click();
  else await button("提取所选范围").click();
  await page.waitForFunction(() =>
    window.__assetQa.tasks.some((task) => task.status === "completed"),
  );
  await page
    .locator('.asset-tool-results[aria-busy="false"]')
    .waitFor({ state: "attached" });
  await page
    .getByText("当前清单只包含已加载范围，可继续组合其他分类、部位与对象。", {
      exact: true,
    })
    .waitFor();
  const calls = await commands();
  const taskCalls = calls.filter((call) => call.command.startsWith("task:"));
  assert.equal(taskCalls.length, 1, "每次显式操作仅创建对应范围任务");
  const args = taskCalls[0].args;
  assert.equal(args.command, command);
  assert.equal(args.queries.length, 1);
  verifyQuery(args.queries[0], direction);
  await noScan();
  await page
    .getByText("尚未全量扫描", { exact: true })
    .waitFor({ state: "attached" });
  assert.equal(await page.getByText("已全量扫描", { exact: true }).count(), 0);
  await pane("图片结果");
  await cards().first().waitFor();
  assert.equal(await cards().count(), direction === "entity" ? 1 : 72);
  const loaded = await page.evaluate(
    () =>
      window.__assetQa.calls
        .filter((call) => call.command === "asset_workbench_query")
        .at(-1).args.query,
  );
  cases.push({
    direction,
    command,
    args,
    loadedQuery: loaded,
    count: await cards().count(),
    noScan: true,
  });
}
async function imageReady() {
  await page.waitForFunction(() => {
    const image = document.querySelector(".asset-tool-preview-canvas img");
    return image?.complete && image.naturalWidth > 0;
  });
}
try {
  for (const direction of ["category", "part", "entity"]) {
    for (const command of ["prepare-selection", "extract-scope"]) {
      const width =
        direction === "category" ? 1366 : direction === "part" ? 900 : 800;
      const height = width === 800 ? 640 : 768;
      await openCold(width, height);
      await selectDirection(direction);
      await layout(`${direction}-${command}-empty`);
      await shot(`${direction}-${command}-empty`);
      await submit(command, direction);
      await layout(`${direction}-${command}-loaded`);
      await shot(`${direction}-${command}-loaded`);
      if (command === "extract-scope") {
        await cards().first().click();
        await pane("原图预览");
        await imageReady();
        const natural = await page
          .locator(".asset-tool-preview-canvas img")
          .evaluate((image) => ({
            width: image.naturalWidth,
            height: image.naturalHeight,
          }));
        assert.ok(natural.width > 1 && natural.height > 1, "必须加载真实 PNG");
        await button("100%").click();
        const box = await page
          .locator(".asset-tool-preview-canvas img")
          .boundingBox();
        assert.equal(box.width, natural.width);
        assert.equal(box.height, natural.height);
        await button("适应").click();
        await shot(`${direction}-${command}-preview`);
        await noScan();
      }
    }
  }
  assert.ok(imageRequests.some((request) => request.view === "full"));
  assert.deepEqual(errors, []);
  passed = true;
} finally {
  if (!passed && page) await shot("failure").catch(() => {});
  const failureState =
    !passed && page
      ? await page
          .evaluate(() => ({
            calls: window.__assetQa?.calls,
            body: document.body.innerText,
          }))
          .catch(() => null)
      : null;
  await context.close();
  function size(directory) {
    return readdirSync(directory, { withFileTypes: true }).reduce(
      (total, item) =>
        item.isSymbolicLink()
          ? total
          : total +
            (item.isDirectory()
              ? size(path.join(directory, item.name))
              : statSync(path.join(directory, item.name)).size),
      0,
    );
  }
  const result = {
    passed,
    base,
    executablePath,
    evidence:
      "真实 React 页面、空清单页内命令夹具与本地 PNG；不代表原生 IPC 或插件真实解析",
    cases,
    layouts,
    errors,
    imageRequests,
    failureState,
    output,
    outputBytesBeforeReport: size(output),
  };
  writeFileSync(
    path.join(output, "result.json"),
    JSON.stringify(result, null, 2),
  );
  console.log(
    JSON.stringify({
      passed,
      cases: cases.length,
      errors,
      output,
      outputBytesBeforeReport: result.outputBytesBeforeReport,
    }),
  );
}
