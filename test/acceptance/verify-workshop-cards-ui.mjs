// Modified by OpenAI - 2026-12-01
// 工坊双视图、固定操作区和作者封面的定向浏览器验收，所有数据使用隔离夹具。
// Modified by OpenAI — 2026-11-28
import { chromium } from "playwright";
import { mkdirSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import assert from "node:assert/strict";
import { installWorkshopFixture } from "./workshop-ui-fixture.mjs";

const output = path.join(
  process.env.APMM_WORKSHOP_WORK ||
    `B:/APMM-next-work/workshop-cards-${readFileSync(
      new URL("../../VERSION", import.meta.url),
      "utf8",
    )
      .trim()
      .replaceAll(".", "")}`,
  "ui",
  randomUUID(),
);
mkdirSync(output, { recursive: true });
const executablePath = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
].find(existsSync);
const context = await chromium.launchPersistentContext(
  path.join(output, "profile"),
  { executablePath, headless: true, viewport: { width: 1380, height: 960 } },
);
const page = await context.newPage();
const errors = [],
  checks = [],
  responsiveLayouts = [];
let passed = false;
page.on("pageerror", (error) => errors.push(error.message));
await context.addInitScript(() => {
  localStorage.setItem("apmm.welcomed", "true");
  localStorage.setItem("apmm.reduce-motion", "true");
});
await page.route("**/__workspace", (route) =>
  route.fulfill({ json: { resources: [], gameDir: null } }),
);
const nav = (name) =>
  page.locator(".nav-item").filter({ hasText: name }).first();
const base = process.env.APMM_UI_URL || "http://127.0.0.1:1435/";
async function load() {
  await page.goto(base);
  await nav("设置").waitFor();
  await installWorkshopFixture(page);
  await page.evaluate(() => {
    const items = window.__workshopFixture.listing.works;
    const original = items[0];
    original.work.author = "星空工作室与创作伙伴\n联合作者第二行应当截断";
    original.work.description = "为角色添加星空主题卡面与透明效果。\n".repeat(
      50,
    );
    original.work.updatedAt = 1794697200;
    original.work.tags = Array.from({ length: 10 }, (_, i) => ({
      name: `主题标签${i + 1}`,
      highlight: i === 0,
    }));
    items.push({
      ...structuredClone(original),
      work: {
        ...structuredClone(original.work),
        id: "update",
        title: "有更新的星空主题作品",
        version: "2.0",
      },
      installedVersion: "1.0",
      updateAvailable: true,
    });
    items[1].work.cover = "";
    items[2].work.cover = "broken.png";
    // 多于一行的作品用于捕获超宽窗口继续增长列数的回归。
    for (let i = 0; i < 8; i++) {
      items.push({
        ...structuredClone(original),
        work: {
          ...structuredClone(original.work),
          id: `responsive-${i}`,
          title: `响应式布局作品 ${i + 1}`,
          author: "布局验收作者",
          artist: "布局验收画师",
        },
      });
    }
  });
  await nav("创意工坊").click();
  await page.locator(".workshop-card").first().waitFor();
}
const cards = () => page.locator(".workshop-card");
const acquire = (root) =>
  root.getByRole("button", { name: "下载安装", exact: true });
async function visibleInside(locator) {
  const rect = await locator.boundingBox();
  assert.ok(
    rect &&
      rect.y >= 0 &&
      rect.x >= 0 &&
      rect.y + rect.height <= page.viewportSize().height,
    "主操作须完整位于视口内",
  );
  assert.ok(await locator.evaluate((button) => {
    const bounds = button.getBoundingClientRect();
    const modal = button.closest(".modal")?.getBoundingClientRect();
    const hit = document.elementFromPoint(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    return button.contains(hit) && (!modal || bounds.bottom <= modal.bottom && bounds.top >= modal.top);
  }), "主操作须位于弹窗边界内，中心可以直接命中");
  return rect;
}
async function select(label, name) {
  await page.getByRole("combobox", { name: label, exact: true }).click();
  await page.getByRole("option", { name, exact: true }).click();
}
async function verifyResponsiveLayouts() {
  await page.locator(".workshop-image img").first().waitFor();
  for (const mode of ["横向卡片", "封面网格"]) {
    await page.getByRole("button", { name: mode, exact: true }).click();
    for (const width of [800, 1019, 1569, 1920, 2560]) {
      await page.setViewportSize({ width, height: 960 });
      const layout = await page.locator(".workshop-grid").evaluate((grid) => {
        const rect = grid.getBoundingClientRect();
        const cards = Array.from(grid.children, (card) =>
          card.getBoundingClientRect(),
        );
        return {
          columns: getComputedStyle(grid).gridTemplateColumns.split(" ").length,
          firstRowCards: cards.filter(
            (card) => Math.abs(card.y - cards[0].y) < 1,
          ).length,
          insideGrid: cards.every(
            (card) =>
              card.left >= rect.left - 1 && card.right <= rect.right + 1,
          ),
          overflow:
            document.documentElement.scrollWidth > innerWidth ||
            grid.scrollWidth > grid.clientWidth + 1,
          gridWidth: rect.width,
        };
      });
      responsiveLayouts.push({ mode, width, ...layout });
      await page.screenshot({
        path: path.join(
          output,
          `responsive-${mode === "横向卡片" ? "horizontal" : "grid"}-${width}.png`,
        ),
      });
      assert.ok(
        layout.columns >= 1 && layout.columns <= 4,
        `${mode}在 ${width}px 窗口应为 1 至 4 列，实际 ${layout.columns} 列`,
      );
      assert.equal(
        layout.firstRowCards,
        layout.columns,
        "实际首行卡片数应与轨道数一致",
      );
      assert.equal(layout.insideGrid, true, "卡片应完整位于网格内");
      assert.equal(layout.overflow, false, "页面及工坊网格不应横向溢出");
      if (width === 2560) assert.equal(layout.columns, 4, "超宽窗口应显示四列");
      if (width === 800)
        assert.ok(layout.columns < 4, "窄窗口应随卡片最小宽度减列");
      if (width === 800 && mode === "横向卡片")
        assert.equal(layout.columns, 1, "窄窗口横向卡片应回落至一列");
    }
  }
  await page.setViewportSize({ width: 1380, height: 960 });
  await page.getByRole("button", { name: "横向卡片", exact: true }).click();
  checks.push(
    "双视图在 800/1019/1569/1920/2560px 窗口保持 1 至 4 列且无横向溢出",
  );
}
try {
  await load();
  const actionButton = (title) =>
    cards().filter({ hasText: title }).locator(".work-card-actions > button");
  const installedButton = actionButton("同版本作品");
  const updateButton = actionButton("有更新的星空主题作品");
  const downloadButton = actionButton("星空卡面");
  assert.equal(await installedButton.innerText(), "已安装");
  assert.equal(await installedButton.isDisabled(), true);
  assert.equal(await updateButton.innerText(), "有更新");
  assert.equal(await updateButton.isEnabled(), true);
  assert.equal(await downloadButton.innerText(), "下载安装");
  const actionColors = await Promise.all(
    [installedButton, updateButton, downloadButton].map((button) =>
      button.evaluate((element) => getComputedStyle(element).backgroundColor),
    ),
  );
  assert.equal(new Set(actionColors).size, 3, "三种工坊状态须使用不同背景色");
  checks.push("工坊状态按钮文案、可用状态和三种颜色区分");
  await verifyResponsiveLayouts();
  const widths = await page
    .locator(".workshop-grid")
    .evaluate(
      (el) => getComputedStyle(el).gridTemplateColumns.split(" ").length,
    );
  assert.ok(widths >= 2, `工坊至少显示两列，当前为 ${widths} 列`);
  assert.equal(
    await page
      .getByRole("button", { name: "横向卡片", exact: true })
      .getAttribute("aria-pressed"),
    "true",
  );
  const authorLines = await cards()
    .first()
    .locator(".work-card-author")
    .evaluate((el) => ({
      height: el.clientHeight,
      line: parseFloat(getComputedStyle(el).lineHeight),
    }));
  assert.ok(authorLines.height <= authorLines.line + 1);
  await page.locator(".workshop-image img").first().waitFor();
  await page.getByText("封面暂不可用", { exact: true }).waitFor();
  await page.screenshot({ path: path.join(output, "horizontal.png") });
  await page.getByRole("button", { name: "封面网格", exact: true }).click();
  await page.screenshot({ path: path.join(output, "grid.png") });
  await load();
  assert.equal(
    await page
      .getByRole("button", { name: "封面网格", exact: true })
      .getAttribute("aria-pressed"),
    "true",
  );
  await page.getByRole("textbox", { name: "搜索工坊" }).fill("星空画师");
  await page.getByRole("button", { name: "横向卡片", exact: true }).click();
  assert.equal(
    await page.getByRole("textbox", { name: "搜索工坊" }).inputValue(),
    "星空画师",
  );
  assert.equal(await cards().count(), 4);
  checks.push("双视图、两列断点、署名单行截断、缺图及坏图、偏好恢复和画师搜索");

  await cards()
    .first()
    .getByRole("button", { name: "星空卡面", exact: true })
    .click();
  const detail = page.locator(".workshop-detail");
  const start = await visibleInside(acquire(detail));
  await detail.locator(".work-detail-scroll").evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  const end = await visibleInside(acquire(detail));
  assert.equal(start.y, end.y);
  await page.screenshot({ path: path.join(output, "detail-scrolled.png") });
  await detail.locator(".work-detail-scroll").evaluate((el) => {
    el.scrollTop = 0;
  });
  await detail
    .getByRole("button", { name: "作者主页 ↗", exact: true })
    .click();
  assert.deepEqual(await page.evaluate(() => window.__workshopFixture.links), [
    "https://example.com/author",
  ]);
  await detail
    .getByRole("button", { name: "放大星空卡面", exact: true })
    .click();
  await page.locator(".pan-zoom-scale").waitFor();
  await page.keyboard.press("Escape");
  assert.equal(
    await page.evaluate(() => window.__workshopFixture.requests.length),
    0,
  );
  await page.screenshot({ path: path.join(output, "detail.png") });
  await page.setViewportSize({ width: 800, height: 680 });
  await visibleInside(acquire(detail));
  await detail.locator(".work-detail-scroll").evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await visibleInside(acquire(detail));
  await page.screenshot({ path: path.join(output, "detail-narrow.png") });
  await page.keyboard.press("Escape");
  assert.equal(
    await page
      .locator(".workshop-grid")
      .evaluate(
        (el) => getComputedStyle(el).gridTemplateColumns.split(" ").length,
      ),
    1,
  );
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await page.screenshot({ path: path.join(output, "horizontal-narrow.png") });
  checks.push("长详情滚动及窄窗口主操作始终可见，图片放大独立、作者链接可点击");

  await page.setViewportSize({ width: 800, height: 600 });
  await page.evaluate(() => {
    const files = window.__workshopFixture.listing.works[0].work.files;
    for (let i = 0; i < 60; i++)
      files.push({ ...files[0], canonical: `slot${i}`, name: `long-${i}.png` });
  });
  await acquire(cards().first()).click();
  assert.equal(await page.locator(".workshop-detail").count(), 0);
  const apply = page.getByRole("checkbox", { name: "加入并应用到游戏" });
  assert.equal(await apply.isChecked(), false);
  const addToLibrary = page.getByRole("button", { name: "加入本地库", exact: true });
  const initialAction = await visibleInside(addToLibrary);
  await page.getByRole("dialog").locator(".wizard-body").evaluate((body) => {
    body.scrollTop = body.scrollHeight;
    if (body.scrollTop === 0) throw Error("长清单正文应能独立滚动");
  });
  const finalAction = await visibleInside(addToLibrary);
  assert.equal(finalAction.y, initialAction.y);
  await addToLibrary.click();
  assert.deepEqual(
    await page.evaluate(
      () => window.__workshopFixture.requests.at(-1).args.applyFiles,
    ),
    [],
  );
  await acquire(cards().first()).click();
  await apply.check();
  assert.equal(await page.getByRole("button", { name: "确认加入并应用" }).isDisabled(), true);
  await select("UT_HandCard_10001 应用候选", "同名.png · bbbbbbbb");
  await visibleInside(page.getByRole("button", { name: "确认加入并应用", exact: true }));
  await page
    .getByRole("button", { name: "确认加入并应用", exact: true })
    .click();
  assert.deepEqual(
    await page.evaluate(
      () => window.__workshopFixture.requests.at(-1).args.applyFiles,
    ),
    ["two.png"],
  );
  await cards()
    .filter({ hasText: "同版本作品" })
    .getByRole("button", { name: "同版本作品", exact: true })
    .click();
  assert.equal(
    await page
      .locator(".workshop-detail")
      .getByRole("button", { name: "已安装" })
      .isDisabled(),
    true,
  );
  await page.getByRole("button", { name: "移除作品", exact: true }).click();
  await page.getByRole("alert").waitFor();
  const count = await page.evaluate(
    () => window.__workshopFixture.requests.length,
  );
  await page.getByRole("button", { name: "取消移除", exact: true }).click();
  assert.equal(
    await page.evaluate(() => window.__workshopFixture.requests.length),
    count,
  );
  // 模拟任务完成后目录重新查询，详情应读取最新条目而非打开时的副本。
  await page.evaluate(() => {
    window.__workshopFixture.listing.works[1].updateAvailable = true;
  });
  await page
    .locator(".workshop-page .page-heading button")
    .evaluate((el) => el.click());
  await page
    .locator(".workshop-detail")
    .getByRole("button", { name: "有更新" })
    .waitFor();
  await page.keyboard.press("Escape");
  checks.push(
    "卡片直达预检、默认仅入库、显式候选应用、移除取消及打开详情后的状态刷新",
  );

  await page.setViewportSize({ width: 1380, height: 960 });
  await nav("设置").click();
  await page.getByRole("tab", { name: "工坊", exact: true }).click();
  await page.getByRole("checkbox", { name: /^作者模式/ }).setChecked(true);
  await nav("投稿").click();
  await page.getByRole("button", { name: "新建作品", exact: true }).click();
  await page.getByLabel("名称 *", { exact: true }).fill("投稿封面验证");
  await page
    .getByLabel("作者显示名", { exact: true })
    .fill("作者甲\n作者乙\n作者丙");
  await page.getByLabel("画师", { exact: true }).fill("画师甲");
  await page
    .getByLabel("简介 *", { exact: true })
    .fill("作者模式使用同一套工坊卡片预览。");
  await page.getByLabel("作品版本 *", { exact: true }).fill("1.0");
  await page
    .getByLabel("作者主页链接", { exact: true })
    .fill("https://example.com/author\n");
  await page
    .getByLabel("作品来源链接", { exact: true })
    .fill("https://example.com/source");
  await page.getByLabel("标签", { exact: true }).fill("主题");
  await page.getByRole("button", { name: "添加标签", exact: true }).click();
  await page.getByLabel("标签", { exact: true }).fill("主题");
  await page.getByRole("button", { name: "添加标签", exact: true }).click();
  await page.getByRole("alert").filter({ hasText: "不能重复" }).waitFor();
  await page.getByLabel("标签", { exact: true }).fill("");
  await page.evaluate(() => window.__workshopFixture.pickPaths.push(
    ["B:/fixtures/one.png", "B:/fixtures/two.png"],
  ));
  const addSources = page.getByRole("button", { name: "添加 PNG / ZIP / .apmod" });
  await addSources.click();
  await page.locator(".author-files").getByText("two.png", { exact: true }).waitFor();
  assert.equal(await page.locator(".author-files .author-file").count(), 2);
  await page.evaluate(() => window.__workshopFixture.pickPaths.push(
    ["B:/fixtures/three.png", "B:/fixtures/locked.part001.apmod", "B:/fixtures/locked.part002.apmod"],
  ));
  await addSources.click();
  const retry = page.getByRole("dialog").filter({ hasText: "locked.part001.apmod" });
  await retry.getByRole("button", { name: "添加到草稿" }).click();
  await retry.getByText("密码错误", { exact: true }).waitFor();
  await retry.getByLabel("locked.part001.apmod 包密码").fill("fixture");
  await retry.getByRole("button", { name: "重试失败项" }).click();
  await retry.waitFor({ state: "hidden" });
  assert.deepEqual(await page.locator(".author-files .author-file strong").allTextContents(),
    ["one.png", "two.png", "three.png", "locked.part001.apmod"]);
  checks.push("多选图片直接入稿，分卷只解析一次，混合来源仅重试失败项");
  await page.evaluate(() =>
    window.__workshopFixture.pickPaths.push(
      "B:/APMM-next-work/fixture/cover.png",
    ),
  );
  await page.getByRole("button", { name: "选择封面", exact: true }).click();
  await page.getByRole("button", { name: "替换封面", exact: true }).waitFor();
  const firstCover = await page.evaluate(
    () => window.__workshopFixture.author.drafts[0].images[0].id,
  );
  await page.evaluate(() =>
    window.__workshopFixture.pickPaths.push(
      "B:/APMM-next-work/fixture/bad.png",
    ),
  );
  await page.getByRole("button", { name: "替换封面", exact: true }).click();
  await page.getByRole("status").filter({ hasText: "图片解码失败" }).waitFor();
  assert.equal(
    await page.evaluate(
      () => window.__workshopFixture.author.drafts[0].images[0].id,
    ),
    firstCover,
  );
  await page.evaluate(() =>
    window.__workshopFixture.pickPaths.push(
      "B:/APMM-next-work/fixture/new.png",
    ),
  );
  await page.getByRole("button", { name: "替换封面", exact: true }).click();
  await page.waitForFunction(
    (id) => window.__workshopFixture.author.drafts[0].images[0].id !== id,
    firstCover,
  );
  await page.locator(".author-card-preview").scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(output, "author-preview.png") });
  await page
    .getByRole("button", { name: "预览投稿与导出", exact: true })
    .click();
  const snapshot = page.getByRole("dialog", {
    name: "确认投稿快照",
    exact: true,
  });
  await snapshot.locator(".author-card-preview").waitFor();
  await snapshot.getByRole("button", { name: "封面网格", exact: true }).click();
  assert.equal(
    await snapshot.locator(".work-card-author").textContent(),
    "作者：作者甲\n作者乙\n作者丙",
  );
  const saved = await page.evaluate(
    () => window.__workshopFixture.author.drafts[0].metadata,
  );
  assert.equal(saved.artist, "画师甲");
  assert.deepEqual(saved.authorUrls, ["https://example.com/author"]);
  assert.equal(saved.sourceUrl, "https://example.com/source");
  await page.screenshot({ path: path.join(output, "snapshot.png") });
  await page.keyboard.press("Escape");
  checks.push(
    "作者画师与链接保存、标签去重、封面替换失败保留、草稿与快照共用双视图预览",
  );
  await page.getByRole("button", { name: "返回草稿", exact: true }).click();
  await page.getByRole("button", { name: "编辑", exact: true }).first().click();
  assert.equal(
    await page.getByLabel("画师", { exact: true }).inputValue(),
    "画师甲",
  );
  assert.equal(
    await page.getByLabel("作者主页链接", { exact: true }).inputValue(),
    "https://example.com/author",
  );
  await nav("创意工坊").click();
  await page.getByTitle("切换主题", { exact: true }).click();
  await page.waitForFunction(
    () => document.documentElement.dataset.theme === "dark",
  );
  await page.screenshot({ path: path.join(output, "dark.png") });
  assert.deepEqual(errors, []);
  passed = true;
} catch (error) {
  errors.push(error.stack || String(error));
  throw error;
} finally {
  await page
    .screenshot({ path: path.join(output, "last-state.png") })
    .catch(() => {});
  writeFileSync(
    path.join(output, "report.json"),
    JSON.stringify(
      { output, passed, checks, responsiveLayouts, errors },
      null,
      2,
    ),
  );
  await context.close();
  console.log(JSON.stringify({ output, passed, checks, errors }, null, 2));
}
