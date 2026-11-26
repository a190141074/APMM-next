// 验收可批注的浏览器预设、作者、包向导和布局；隔离状态只存在于 B 盘测试浏览器。
import { chromium } from "playwright";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { verifyRemainingPreviewFlows } from "./browser-comments-preview-flows.mjs";

const base = process.env.APMM_UI_URL || "http://127.0.0.1:1420/";
const output = path.join(
  process.env.APMM_COMMENTS_WORK ||
    "B:/APMM-next-work/browser-comments-20261121",
  "browser",
  randomUUID(),
);
mkdirSync(output, { recursive: true });
const response = await fetch(new URL("/__workspace", base));
assert.equal(response.status, 200);
const actual = await response.json();
const source = actual.resources.find(
  (r) =>
    r.category === "heroes" &&
    r.files.length > 1 &&
    r.files.filter((f) => f.path).length > 1,
);
assert.ok(source, "真实预览需要至少两个可读取的同部位候选");
const fixture = {
  resources: [
    { ...source, files: source.files.filter((f) => f.path).slice(0, 2) },
  ],
  gameDir: actual.gameDir,
};
const executablePath = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
].find(existsSync);
const context = await chromium.launchPersistentContext(
  path.join(output, "profile"),
  { executablePath, headless: true, viewport: { width: 1380, height: 960 } },
);
const page = await context.newPage();
// 共享工作区的构建或文档改动会触发 Vite 重载；验收会话固定源码快照，避免清空模拟队列。
await page.routeWebSocket("**/*", (socket) => socket.close());
const checks = [],
  errors = [];
let passed = false;
page.on("pageerror", (error) => errors.push(error.message));
await context.addInitScript(() => {
  localStorage.setItem("apmm.welcomed", "true");
  localStorage.setItem("apmm.reduce-motion", "true");
  localStorage.setItem("apmm.demo-author-mode", "true");
});
await page.route("**/__workspace", (route) => route.fulfill({ json: fixture }));
const nav = (name) =>
  page.locator(".nav-item").filter({ hasText: name }).first();
const dialog = () => page.getByRole("dialog").last();
const call = (name, args = {}) =>
  page.evaluate(
    async ({ name, args }) => {
      const serviceUrl = performance
        .getEntriesByType("resource")
        .map((entry) => entry.name)
        .find(
          (url) => new URL(url).pathname === "/src-ui/core/services/app.ts",
        );
      if (!serviceUrl) throw Error("没有找到页面实际加载的服务模块");
      return (await import(serviceUrl)).appService.command(name, args);
    },
    { name, args },
  );
try {
  await page.goto(base);
  await nav("预设").click();
  await page.getByRole("button", { name: "创建预设", exact: true }).click();
  await dialog().getByRole("textbox").first().fill("批注预设");
  await dialog()
    .getByRole("button", { name: /保存|创建/, exact: false })
    .last()
    .click();
  await page
    .locator(".preset-list")
    .getByRole("button", { name: "批注预设", exact: true })
    .waitFor();
  assert.equal((await call("tasks_list"))[0].status, "completed");
  checks.push("同部位两候选创建预设任务完成，任务中心与列表同步");

  await nav("投稿").click();
  await page.getByRole("button", { name: "新建作品", exact: true }).click();
  await page
    .getByRole("textbox", { name: "名称 *", exact: true })
    .fill("浏览器批注作品");
  await page
    .getByRole("textbox", { name: "作者显示名", exact: true })
    .fill("预览作者");
  await page
    .getByRole("textbox", { name: "简介 *", exact: true })
    .fill("用于标注完整草稿与导出流程。");
  await page
    .getByRole("textbox", { name: "作品版本 *", exact: true })
    .fill("1.0.0");
  await page.getByRole("button", { name: "从本地库选择", exact: true }).click();
  const library = dialog();
  assert.equal(await library.locator(".selection-tree-file").count(), 2);
  await library
    .locator(".selection-tree-file input[type=checkbox]")
    .first()
    .check();
  const image = library.locator("img").first();
  await image.waitFor();
  await page.waitForFunction(() =>
    [...document.querySelectorAll(".author-library-tree img")].some(
      (img) => img.complete && img.naturalWidth > 0,
    ),
  );
  await library.screenshot({ path: path.join(output, "author-tree.png") });
  await library
    .getByRole("button", { name: "添加所选资源", exact: true })
    .click();
  await page
    .getByRole("button", { name: "预览投稿与导出", exact: true })
    .click();
  await dialog()
    .getByRole("button", { name: "导出投稿包", exact: true })
    .click();
  await page
    .locator(".preview-file-dialog")
    .getByRole("button", { name: "模拟保存", exact: true })
    .click();
  await page.waitForFunction(async () => {
    const serviceUrl = performance
      .getEntriesByType("resource")
      .map((entry) => entry.name)
      .find((url) => new URL(url).pathname === "/src-ui/core/services/app.ts");
    return (
      (await (await import(serviceUrl)).appService.command("author_state"))
        .receipts.length === 1
    );
  });
  await dialog().getByRole("button", { name: "关闭", exact: true }).click();
  await page.getByRole("button", { name: "返回草稿", exact: true }).click();
  await page.getByRole("button", { name: "删除", exact: true }).click();
  await dialog().getByRole("button", { name: "删除草稿", exact: true }).click();
  await page.getByText("暂无草稿", { exact: true }).waitFor();
  const author = await call("author_state");
  assert.equal(author.drafts.length, 0);
  assert.equal(author.receipts.length, 1);
  assert.equal(author.works[0].published, null);
  checks.push(
    "草稿保存、树形库选择与真实图片解码、投稿快照模拟导出、删除保留回执",
  );

  await nav("角色").click();
  await page.locator(".package-menu > summary").click();
  await page.getByText("导出加密包", { exact: true }).click();
  await dialog().getByRole("button", { name: "下一步", exact: false }).click();
  assert.equal(await dialog().locator(".selection-tree-file").count(), 2);
  await dialog().screenshot({
    path: path.join(output, "package-export-tree.png"),
  });
  await dialog().getByRole("button", { name: "开始导出", exact: true }).click();
  await page
    .locator(".preview-file-dialog")
    .getByRole("button", { name: "模拟保存", exact: true })
    .click();
  await page.getByText("成功 2", { exact: false }).waitFor();
  await page.getByRole("button", { name: "返回工作区", exact: true }).click();
  checks.push("包导出树形多候选、模拟保存与终态统计");

  await page.locator(".package-menu > summary").click();
  await page.getByText("导入加密包", { exact: true }).click();
  await dialog().getByRole("button", { name: "选择文件", exact: true }).click();
  const picker = page.locator(".preview-file-dialog");
  await picker.getByLabel(/示例资源包/).check();
  await picker.getByRole("button", { name: "选择示例", exact: true }).click();
  await dialog()
    .getByRole("button", { name: "分析并保存", exact: true })
    .click();
  assert.equal(await dialog().locator(".selection-tree-file").count(), 2);
  await dialog().screenshot({
    path: path.join(output, "package-import-tree.png"),
  });
  for (const checkbox of await dialog()
    .locator(".selection-tree-file input[type=checkbox]")
    .all())
    await checkbox.check();
  await dialog().getByRole("button", { name: "保存审查", exact: true }).click();
  const savedSessions = await call("import_sessions_list");
  assert.equal(savedSessions.sessions.length, 1);
  await dialog()
    .getByRole("button", { name: "保留并关闭", exact: true })
    .click();
  await nav("设置").click();
  await page.getByRole("tab", { name: "安全与维护", exact: true }).click();
  await page.getByRole("button", { name: "继续审查", exact: true }).click();
  await dialog().locator(".selection-tree-file").first().waitFor();
  assert.equal(
    await dialog().locator(".selection-tree-file input:checked").count(),
    2,
  );
  await dialog()
    .getByRole("button", { name: "确认当前版本并导入", exact: true })
    .click();
  await page.getByText(/成功 0.*跳过 2.*失败 0/).waitFor();
  await page.getByRole("button", { name: "返回工作区", exact: true }).click();
  assert.equal((await call("import_sessions_list")).sessions.length, 0);
  checks.push(
    "同一新版导入审查界面：示例包、树和图片、保存关闭、设置中恢复，后台正确跳过已有两项",
  );

  await verifyRemainingPreviewFlows({
    page,
    nav,
    dialog,
    call,
    checks,
    output,
  });

  await nav("插件市场").click();
  assert.equal(await page.locator(".plugin-market-group").count(), 2);
  await page.screenshot({ path: path.join(output, "plugin-market.png") });
  await nav("APX").click();
  await page.getByText("清单生成", { exact: false }).waitFor();
  const tab = await page.locator(".apx-page .segmented-scroll").boundingBox();
  assert.ok(tab.height < 58, `渠道选择栏仍过高：${tab.height}`);
  await page.screenshot({ path: path.join(output, "apx.png") });
  for (const width of [867, 1380]) {
    await page.setViewportSize({ width, height: 796 });
    assert.equal(
      await page.evaluate(
        () => document.documentElement.scrollWidth > innerWidth,
      ),
      false,
      `APX在${width}横向溢出`,
    );
  }
  checks.push("插件按功能分组卡片、APX版本时间与紧凑渠道栏、窄窗无横向溢出");
  assert.deepEqual(errors, []);
  passed = true;
} catch (error) {
  errors.push(String(error));
  await page
    .screenshot({ path: path.join(output, "failure.png"), fullPage: true })
    .catch(() => {});
  throw error;
} finally {
  writeFileSync(
    path.join(output, "report.json"),
    JSON.stringify(
      {
        passed,
        checks,
        errors,
        base,
        source: "只读实际预览中的一个槽位与两个候选，隔离浏览器模拟状态",
        output,
      },
      null,
      2,
    ),
  );
  await context.close();
  console.log(JSON.stringify({ passed, output, checks, errors }));
}
