// 隔离工作台交互验收：真实页面与本地 PNG，命令仅使用页内夹具。修改日期：2026-11-27。
import { chromium } from "playwright";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";

const output = path.join(
  process.env.APMM_ASSET_UI_WORK ||
    "B:/APMM-next-work/asset-workbench-20261126/ui",
  randomUUID(),
);
mkdirSync(output, { recursive: true });
const executablePath = [
  process.env.APMM_BROWSER_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
].find((file) => file && existsSync(file));
assert.ok(executablePath, "需要已有 Chrome 或 Edge；验收不会下载浏览器。");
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
  assert.ok(existsSync(source), `原图夹具不存在：${source}`);
const context = await chromium.launchPersistentContext(
  path.join(output, "profile"),
  { executablePath, headless: true, viewport: { width: 1366, height: 768 } },
);
const page = await context.newPage();
const errors = [],
  checks = [],
  layouts = [];
let failNextFullImage = false;
let passed = false;
page.on("pageerror", (error) => errors.push(error.message));
// 其他并行任务改写测试或生成文件也会触发 Vite 整页重载，本轮交互固定使用打开时的源码。
await page.route("**/@vite/client", async (route) => {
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
await page.route("**/__assetqa/*.png*", (route) => {
  if (
    failNextFullImage &&
    new URL(route.request().url()).searchParams.get("assetView") === "full"
  ) {
    failNextFullImage = false;
    return route.fulfill({
      status: 503,
      body: "isolated transient image failure",
    });
  }
  const name = new URL(route.request().url()).pathname
    .split("/")
    .pop()
    .replace(".png", "");
  return route.fulfill({ path: sources[name], contentType: "image/png" });
});
const base = process.env.APMM_UI_URL || "http://127.0.0.1:1457/";
const button = (name) => page.getByRole("button", { name, exact: true });
const cards = () => page.locator(".asset-tool-image-card");
const selected = () => page.locator(".asset-tool-selected-count strong");
const search = () => page.getByRole("textbox", { name: "搜索图片名称或 ID" });
const count = async (value) => {
  await selected()
    .filter({ hasText: new RegExp(`^${value}$`) })
    .waitFor();
};
async function category(name) {
  await page
    .locator(".asset-tool-category-nav button")
    .filter({ hasText: new RegExp(`^${name}\\d*`) })
    .click();
  await page
    .locator('.asset-tool-results[aria-busy="false"]')
    .waitFor({ state: "attached" });
}
async function inside(locator, label) {
  const box = await locator.boundingBox();
  assert.ok(
    box &&
      box.x >= 0 &&
      box.y >= 0 &&
      box.x + box.width <= page.viewportSize().width + 1 &&
      box.y + box.height <= page.viewportSize().height + 1,
    `${label} 应当在视口内：${JSON.stringify(box)}`,
  );
  return box;
}
async function layout(name) {
  await inside(button("提取所选范围"), `${name}提取按钮`);
  await inside(button("导出 PNG"), `${name}导出按钮`);
  await inside(page.locator(".asset-tool-task-strip"), `${name}完整任务栏`);
  const main = await page.locator(".main-content").boundingBox();
  const workbench = await page.locator(".asset-tool-workbench").boundingBox();
  const panes = await page.locator(".asset-tool-panes").boundingBox();
  const strip = await page.locator(".asset-tool-task-strip").boundingBox();
  assert.ok(
    strip.y + strip.height <= main.y + main.height,
    `${name}完整任务栏不能被内容区裁切`,
  );
  assert.ok(
    workbench.width >= main.width - 45 && workbench.height >= main.height - 40,
    `${name}工作台应填满内容区`,
  );
  assert.ok(panes.height >= 100, `${name}素材面板高度不足`);
  const overflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth > innerWidth ||
      document.documentElement.scrollHeight > innerHeight,
  );
  assert.equal(overflow, false, `${name}不应产生整页溢出`);
  layouts.push({ name, viewport: page.viewportSize(), main, workbench, panes });
}
async function imageReady() {
  await page.waitForFunction(() => {
    const image = document.querySelector(".asset-tool-preview-canvas img");
    return image?.complete && image.naturalWidth > 0;
  });
}
async function screenshot(name) {
  await page.screenshot({ path: path.join(output, `${name}.png`) });
}
try {
  await page.goto(
    new URL("test/acceptance/asset-workbench-fixture.html", base).href,
  );
  await cards().first().waitFor();
  await button("扫描全部图片（较慢）").waitFor({ state: "visible" });
  assert.equal(
    await page.evaluate(
      () =>
        window.__assetQa.calls.filter((call) =>
          call.command.startsWith("task:"),
        ).length,
    ),
    0,
    "打开页面不能扫描或提取",
  );
  assert.equal(await cards().count(), 72);
  await layout("1366x768");
  await cards().nth(2).click();
  await imageReady();
  await screenshot("1366-fit");
  const natural = await page
    .locator(".asset-tool-preview-canvas img")
    .evaluate((image) => ({
      width: image.naturalWidth,
      height: image.naturalHeight,
    }));
  await button("100%").click();
  const actual = await page
    .locator(".asset-tool-preview-canvas img")
    .boundingBox();
  assert.equal(actual.width, natural.width);
  assert.equal(actual.height, natural.height);
  const stage = page.locator(".asset-tool-preview-stage");
  const stageBox = await stage.boundingBox();
  await page.mouse.move(stageBox.x + 120, stageBox.y + 90);
  await page.mouse.down();
  await page.mouse.move(stageBox.x + 50, stageBox.y + 30, { steps: 5 });
  await page.mouse.up();
  const scroll = await stage.evaluate((node) => ({
    left: node.scrollLeft,
    top: node.scrollTop,
  }));
  assert.ok(scroll.left > 0 || scroll.top > 0, "原图应当可拖动平移");
  await button("放大原图").click();
  assert.ok(
    (await page.locator(".asset-tool-preview-canvas img").boundingBox()).width >
      natural.width,
  );
  await button("缩小原图").click();
  await button("深色背景").click();
  assert.equal(await button("深色背景").getAttribute("aria-pressed"), "true");
  await screenshot("1366-original-pan");
  await button("适应").click();
  assert.ok(
    await page.evaluate(() =>
      window.__assetQa.imageCalls.some(
        (call) => call.path === "/__assetqa/hero.png" && !call.thumbnail,
      ),
    ),
  );
  checks.push(
    "进入页面不自动扫描；完整PNG原图适应、100%、缩放、拖动和透明背景",
  );
  failNextFullImage = true;
  await cards().first().click();
  await page.getByText("原图加载失败", { exact: true }).waitFor();
  const beforeRetry = await page.evaluate(() => ({
    ...window.__assetQa.items.find((row) => row.id === "card-1"),
  }));
  await page.evaluate(() => window.__assetQa.reuseNextExtraction());
  await button("重新校验并提取").click();
  await page.getByText("隔离夹具任务完成", { exact: true }).waitFor();
  await imageReady();
  const afterRetry = await page.evaluate(() =>
    window.__assetQa.items.find((row) => row.id === "card-1"),
  );
  assert.equal(afterRetry.sha256, beforeRetry.sha256);
  assert.equal(afterRetry.imagePath, beforeRetry.imagePath);
  checks.push("完整原图临时加载失败后，显式校验复用同sha原图仍可恢复显示");
  await cards().nth(2).click();
  await imageReady();

  await button("下一页图片").click();
  await cards().nth(21).waitFor();
  assert.equal(await cards().count(), 22);
  await button("上一页图片").click();
  await cards().nth(71).waitFor();
  await button("详细列表").click();
  assert.ok(await page.locator(".asset-tool-results-scroll.list").isVisible());
  await screenshot("1366-list");
  await button("图片网格").click();
  await button("选择 UT_HandCard_10007").click();
  await count(1);
  await category("角色");
  await cards().first().waitFor();
  await button("选择全部筛选结果").click();
  await count(91);
  await button("取消选择 UT_Hero_Card_101").click();
  await count(90);
  await button("移除范围 当前筛选结果").click();
  await count(1);
  await button("选择 UT_Hero_Card_101").click();
  await count(2);
  await button("取消选择 UT_Hero_Card_101").click();
  await count(1);
  await button("选择全部筛选结果").click();
  await count(91);
  checks.push("范围排除后移除范围，再手选同一图片可恢复选择");
  await category("界面素材");
  await cards().nth(1).waitFor();
  await button("选择全部筛选结果").click();
  await count(93);
  await button("仅看已选").click();
  await page
    .locator(".asset-tool-pagination small")
    .filter({ hasText: "93" })
    .waitFor();
  await page
    .getByRole("textbox", { name: "范围方案名称" })
    .fill("角色与界面动态方案");
  await page.getByRole("checkbox", { name: "保存待处理的组合范围" }).check();
  await button("保存方案").click();
  await page.waitForFunction(() => window.__assetQa.scopes().length === 1);
  const saved = await page.evaluate(() => window.__assetQa.scopes()[0]);
  assert.ok(saved.queries.some((query) => query.category === "heroes"));
  assert.ok(saved.queries.some((query) => query.category === "ui"));
  assert.ok(saved.queries.some((query) => query.ids?.includes("card-1")));
  assert.ok(
    saved.queries.every(
      (query) => query.offset === undefined && query.limit === undefined,
    ),
  );
  await screenshot("1366-multi-range");
  await page.evaluate(async () => {
    const qa = window.__assetQa;
    qa.items.push({
      ...qa.items.find((item) => item.id === "hero-1"),
      id: "future-hero",
      name: "UT_Hero_Card_99999",
    });
  });
  await button("扫描全部图片（较慢）").click();
  await count(94);
  checks.push(
    "72项分页、网格/列表、跨筛选单选与多范围并集、保存规则而非快照、新资源重匹配",
  );

  await page.evaluate(() => window.__assetQa.failNextExtraction());
  await button("提取所选范围").click();
  await button("取消").waitFor();
  await button("重试失败项").waitFor();
  const firstRequest = await page.evaluate(() =>
    window.__assetQa.calls
      .filter((call) => call.command === "task:aux-run")
      .at(-1),
  );
  assert.equal(firstRequest.args.ids.length, 94);
  await page.getByText("1 项未完整处理 · 查看原因").click();
  await page.getByText("隔离夹具：可重试的解码失败", { exact: true }).waitFor();
  await layout("1366x768展开错误");
  await screenshot("1366-partial");
  await button("重试失败项").click();
  await button("取消").waitFor();
  const retry = await page.evaluate(() =>
    window.__assetQa.calls
      .filter((call) => call.command === "task:aux-run")
      .at(-1),
  );
  assert.deepEqual(retry.args.ids, [firstRequest.args.ids[0]]);
  await button("取消").click();
  await page.getByText("隔离夹具任务已取消", { exact: true }).waitFor();
  checks.push("结构化部分失败、查看逐项原因、精确重试失败身份、安全点取消反馈");

  await page.getByRole("checkbox", { name: "包含来源图集" }).check();
  await page.evaluate(() => window.__assetQa.failNextExport());
  await button("导出 PNG").click();
  await button("取消").waitFor();
  const exported = await page.evaluate(() =>
    window.__assetQa.calls
      .filter((call) => call.command === "task:aux-export")
      .at(-1),
  );
  assert.equal(exported.args.includeAtlases, true);
  assert.equal(exported.args.destination, "B:/isolated-asset-export");
  await button("重试失败项").waitFor();
  await button("重试失败项").click();
  await button("取消").waitFor();
  const retriedExport = await page.evaluate(() =>
    window.__assetQa.calls
      .filter((call) => call.command === "task:aux-export")
      .at(-1),
  );
  assert.equal(retriedExport.args.includeAtlases, true);
  assert.equal(retriedExport.args.destination, exported.args.destination);
  assert.deepEqual(retriedExport.args.ids, [exported.args.ids[0]]);
  await button("取消").click();
  checks.push(
    "导出选择、来源图集开关、目标目录和导出部分失败重试参数保留（页内夹具，无真实导出）",
  );

  await page.setViewportSize({ width: 1920, height: 1080 });
  await button("清空").click();
  await button("重置").click();
  await cards().first().waitFor();
  await cards().nth(2).click();
  await imageReady();
  await button("适应").click();
  await layout("1920x1080");
  await screenshot("1920-fit");
  await page.setViewportSize({ width: 900, height: 768 });
  await page.getByRole("group", { name: "工作台面板" }).waitFor();
  await button("图片结果").click();
  await layout("900x768");
  await screenshot("900-results");
  await button("分类与范围").click();
  await page.getByRole("textbox", { name: "范围方案名称" }).waitFor();
  await screenshot("900-filters");
  await button("原图预览").click();
  await imageReady();
  await screenshot("900-preview");
  await page.setViewportSize({ width: 800, height: 640 });
  await button("图片结果").click();
  await layout("800x640");
  await screenshot("800-results");
  await button("分类与范围").click();
  await category("角色");
  await button("图片结果").click();
  await button("选择全部筛选结果").click();
  await count(91);
  await layout("800x640有范围");
  await screenshot("800-selected");
  checks.push("1366、1920、900与800宽度的面板占满、常驻操作可达、窄屏面板切换");
  assert.deepEqual(errors, []);
  passed = true;
} finally {
  if (!passed) await screenshot("failure").catch(() => {});
  writeFileSync(
    path.join(output, "result.json"),
    JSON.stringify(
      {
        passed,
        evidence: "隔离浏览器夹具，不代表原生IPC、真实扫描或实际PNG导出",
        checks,
        layouts,
        errors,
        output,
      },
      null,
      2,
    ),
  );
  await context.close();
  console.log(JSON.stringify({ passed, checks, errors, output }));
}
