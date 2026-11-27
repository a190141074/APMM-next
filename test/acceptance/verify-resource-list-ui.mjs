// 直接列表和原详情的交互回归，所有应用请求只记录到浏览器夹具。
// 修改日期：2026-11-28。验证紧凑层级切换、原图左侧双入口、字体与标准默认尺寸。
import { chromium } from "playwright";
import { mkdirSync, existsSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import assert from "node:assert/strict";
const output = path.join(
  process.env.APMM_RESOURCE_UI_WORK ||
    process.env.APMM_WORK_DIR ||
    "B:/APMM-next-work/resource-ui-validation",
  randomUUID(),
);
mkdirSync(output, { recursive: true });
const executablePath = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
].find(existsSync);
const context = await chromium.launchPersistentContext(
  path.join(output, "profile"),
  { executablePath, headless: true, viewport: { width: 1232, height: 905 } },
);
const page = await context.newPage();
// 并行源码编辑不应让验收页重载并丢失隔离模拟状态。
await page.routeWebSocket("**/*", (socket) => socket.close());
const errors = [],
  checks = [];
page.on("pageerror", (e) => errors.push(e.message));
await context.addInitScript(() => {
  localStorage.setItem("apmm.welcomed", "true");
  localStorage.setItem("apmm.reduce-motion", "false");
  window.__layoutAnimations = [];
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (frames, options) {
    if (options?.duration === 280)
      window.__layoutAnimations.push({
        key: this.dataset.resourceViewKey,
        frames,
      });
    return animate.call(this, frames, options);
  };
});
const picture = (name, color) =>
  `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"><rect width="120" height="120" rx="8" fill="${color}"/><circle cx="60" cy="40" r="24" fill="white" opacity=".4"/><path d="M10 110L40 55L85 80L120 60V120H0Z" fill="white" opacity=".2"/><text x="60" y="108" text-anchor="middle" fill="white" font-size="13">${name}</text></svg>`)}`;
const outimgPath =
  "B:/APMM-next-work/game fixture/outimg/UT_HandCard_10001.png";
const resource = (index, category = "cards", section = "hand") => {
  const canonical =
    category === "cards"
      ? `UT_HandCard_${10001 + index}`
      : `${category}_${section}_${index}`;
  return {
    key: canonical,
    category,
    entityId: category === "cards" ? String(10001 + index) : "10001",
    entityName:
      category === "cards"
        ? ["攻击(中)", "攻击(大)", "名刀：嘎鸣切", "暗影突袭"][index % 4] +
          ` ${index + 1}`
        : "测试角色",
    nameKnown: true,
    aliases: [],
    section,
    sectionLabel:
      section === "event" ? "事件牌" : section === "hand" ? "手牌" : section,
    resourceLabel: section,
    variantKey: "default",
    variantLabel: "默认",
    variantOrder: 0,
    canonical,
    groupKey: "10001",
    fullName: canonical,
    applicationSlot: canonical,
    originalUrl: picture("原版", "#747eae"),
    originalStatus: "ready",
    ...(category === "cards" && index === 0 ? { outimgPath } : {}),
    files: Array.from({ length: index === 0 ? 5 : 2 }, (_, f) => ({
      hash: String(f + 1).repeat(64),
      sourceName: `候选${f + 1}.png`,
      path: picture(`候选${f + 1}`, ["#ac7ab4", "#499796", "#b48162"][f % 3]),
    })),
    activeHash: index % 3 === 0 ? "1".repeat(64) : null,
    disabled: false,
  };
};
const heroAvatar = picture("角色物品图标", "#406884");
const resources = [
  ...Array.from({ length: 90 }, (_, i) =>
    resource(i, "cards", i < 70 ? "hand" : "event"),
  ),
  resource(0, "heroes", "card"),
  resource(1, "heroes", "body"),
  ...["card", "body"].map((section, index) => ({
    ...resource(500 + index, "heroes", section),
    variantKey: "party",
    variantLabel: "派对皮肤",
    variantOrder: 1,
    activeHash: null,
  })),
  {
    ...resource(2, "heroes", "item_icons"),
    canonical: "UT_Item_Hero_10001",
    originalUrl: heroAvatar,
    files: [],
    activeHash: null,
    variantOrder: 1000,
  },
  ...Array.from({ length: 43 }, (_, i) =>
    ["card", "body", "portrait"].map((section, j) => ({
      ...resource(200 + i * 3 + j, "heroes", section),
      entityId: String(11000 + i),
      entityName: `测试角色 ${i + 2}`,
      files: i === 0 || j !== 1 ? [] : resource(200 + i, "heroes").files,
      activeHash: i === 1 && j === 1 ? "1".repeat(64) : null,
      disabled: i === 1 && j === 1,
    })),
  ).flat(),
  ...["20001", "20002"].flatMap((entityId, entity) =>
    ["default", "party"].map((variantKey, variantOrder) => ({
      ...resource(600 + entity * 2 + variantOrder, "monsters", "monster_card"),
      entityId,
      entityName: `层级怪物 ${entity + 1}`,
      sectionLabel: "同名部位",
      resourceLabel: "共享立绘",
      variantKey,
      variantOrder,
      variantLabel: variantOrder ? "派对皮肤" : "默认",
      activeHash: null,
    })),
  ),
  resource(0, "cursors", "up"),
  resource(1, "cursors", "down"),
];
await page.route("**/__workspace", (route) =>
  route.fulfill({ json: { resources, gameDir: null } }),
);
const nav = (name) =>
  page.locator(".nav-item").filter({ hasText: name }).first();
async function go(name, route) {
  await nav(name).click();
  await page.locator(`main[data-route="${route}"]`).waitFor();
  await page.waitForTimeout(450);
}
async function select(label, value) {
  await page.getByRole("combobox", { name: label, exact: true }).click();
  await page.getByRole("option", { name: value, exact: true }).click();
}
async function noOverlap(selector) {
  // ResizeObserver 与虚拟测量异步完成；等待实际行位置稳定，不放宽几何容差。
  await page
    .waitForFunction(
      (selector) => {
        const boxes = [...document.querySelectorAll(selector)]
          .map((element) => element.getBoundingClientRect())
          .sort((a, b) => a.top - b.top);
        return (
          boxes.length > 1 &&
          boxes
            .slice(1)
            .every((box, index) => box.top >= boxes[index].bottom - 1)
        );
      },
      selector,
      { timeout: 1000 },
    )
    .catch(() => {});
  const boxes = await page.locator(selector).evaluateAll((elements) =>
    elements
      .map((element) => ({
        top: element.getBoundingClientRect().top,
        bottom: element.getBoundingClientRect().bottom,
        index: element.dataset.index,
        text: element.textContent.slice(0, 80),
      }))
      .sort((a, b) => a.top - b.top),
  );
  assert.ok(boxes.length > 1, "至少观测两个实际虚拟行");
  if (!boxes.slice(1).every((box, index) => box.top >= boxes[index].bottom - 1))
    writeFileSync(
      path.join(output, "overlapping-rows.json"),
      JSON.stringify({ selector, boxes }, null, 2),
    );
  assert.ok(
    boxes.slice(1).every((box, index) => box.top >= boxes[index].bottom - 1),
    selector,
  );
}
async function switchLayout(label, layout) {
  await page.getByRole("button", { name: label, exact: true }).click();
  await page.locator(`.resource-scroll[data-layout="${layout}"]`).waitFor();
  await page.waitForTimeout(350);
}
try {
  await page.goto(process.env.APMM_UI_URL || "http://127.0.0.1:1433/");
  await nav("卡面").waitFor();
  await page.evaluate(async () => {
    const url = performance
      .getEntriesByType("resource")
      .map((e) => e.name)
      .find((url) => new URL(url).pathname === "/src-ui/core/services/app.ts");
    const { appService } = await import(url);
    if (appService.native) throw Error("浏览器回归不得调用真实 IPC");
    const apply = appService.apply;
    const command = appService.command;
    window.__applyRequests = [];
    window.__revealRequests = [];
    appService.command = async (name, args) => {
      if (name === "outimg_reveal") {
        window.__revealRequests.push(args);
        return;
      }
      return command(name, args);
    };
    appService.apply = async (items) => {
      window.__applyRequests.push(structuredClone(items));
      return apply(items);
    };
  });
  await go("卡面", "cards");
  await page.locator('.resource-scroll[data-layout="list"]').waitFor();
  assert.ok((await page.locator(".compact-part").count()) > 0);
  assert.ok(
    (await page.locator(".compact-part").count()) < 25,
    "列表只挂载可视区域",
  );
  const first = page.locator(
    '.compact-part[data-resource-view-key="UT_HandCard_10001"]',
  );
  assert.equal(
    await page
      .getByRole("combobox", { name: "预览尺寸", exact: true })
      .textContent(),
    "标准",
  );
  assert.equal(
    await first
      .locator(".candidate")
      .first()
      .evaluate((element) => element.getBoundingClientRect().height),
    88,
  );
  checks.push("无尺寸偏好时默认标准档，候选真实边长为 88px");
  assert.equal(await first.locator(".candidate").count(), 4);
  assert.equal(await first.locator(".candidate-divider").count(), 1);
  const dividerBounds = await first.evaluate((element) => {
    const [original, candidate] = element.querySelectorAll(".candidate");
    const divider = element
      .querySelector(".candidate-divider")
      .getBoundingClientRect();
    return {
      originalRight: original.getBoundingClientRect().right,
      candidateLeft: candidate.getBoundingClientRect().left,
      dividerLeft: divider.left,
      dividerRight: divider.right,
      dividerHeight: divider.height,
    };
  });
  assert.ok(
    dividerBounds.originalRight < dividerBounds.dividerLeft &&
      dividerBounds.dividerRight < dividerBounds.candidateLeft,
  );
  assert.equal(dividerBounds.dividerHeight, 88);
  await first
    .getByRole("button", { name: "定位原图文件 UT_HandCard_10001" })
    .click();
  assert.deepEqual(await page.evaluate(() => window.__revealRequests), [
    { path: outimgPath },
  ]);
  assert.equal(await page.evaluate(() => window.__applyRequests.length), 0);
  assert.equal(
    await page
      .getByRole("button", { name: "定位原图文件 UT_HandCard_10002" })
      .isDisabled(),
    true,
  );
  const entryPositions = await first.evaluate((element) => {
    const actions = element
      .querySelector(".candidate-resource-actions")
      .getBoundingClientRect();
    const original = element
      .querySelector(".candidate")
      .getBoundingClientRect();
    return { actionsRight: actions.right, originalLeft: original.left };
  });
  assert.ok(
    entryPositions.actionsRight <= entryPositions.originalLeft,
    "资产与定位独立位于原图左侧",
  );
  assert.equal(
    await first.locator(".candidate-resource-actions button").count(),
    2,
  );
  assert.equal(
    await first
      .getByRole("button", { name: "应用 候选2.png 22222222", exact: true })
      .count(),
    1,
  );
  await first
    .getByRole("button", { name: "比较 候选2.png", exact: true })
    .click();
  await page.getByRole("dialog").waitFor();
  assert.equal(await page.evaluate(() => window.__applyRequests.length), 0);
  await page.keyboard.press("Escape");
  await first
    .getByRole("button", { name: "管理 候选2.png", exact: true })
    .click();
  await page.getByRole("dialog").waitFor();
  assert.equal(await page.evaluate(() => window.__applyRequests.length), 0);
  await page.keyboard.press("Escape");
  await first
    .getByRole("button", { name: "应用 候选2.png 22222222", exact: true })
    .click();
  await page.waitForFunction(() => window.__applyRequests.length === 1);
  assert.deepEqual(await page.evaluate(() => window.__applyRequests[0]), [
    {
      entityId: "10001",
      section: "hand",
      canonical: "UT_HandCard_10001",
      hash: "2".repeat(64),
    },
  ]);
  await page.waitForFunction(() =>
    document.querySelector(
      '.compact-part[data-resource-view-key="UT_HandCard_10001"] .candidate.applied button[aria-label^="应用 候选2"]',
    ),
  );
  await first
    .getByRole("button", { name: "还原 UT_HandCard_10001", exact: true })
    .click();
  await page.waitForFunction(() => window.__applyRequests.length === 2);
  assert.equal(
    await page.evaluate(() => window.__applyRequests[1][0].hash),
    null,
  );
  await first
    .getByRole("button", { name: "更多 UT_HandCard_10001", exact: true })
    .click();
  await page.locator(".detail-page").waitFor();
  assert.equal(await page.locator(".detail-page .candidate").count(), 6);
  assert.equal(await page.locator(".detail-page .candidate-reveal").count(), 1);
  await page.getByRole("button", { name: "返回列表", exact: true }).click();
  await page.getByRole("status").filter({ hasText: "应用状态已刷新" }).click();
  await page.screenshot({ path: path.join(output, "cards-list-wide.png") });
  checks.push(
    "卡面默认直接展开、候选限制与更多完整详情、原图定位／比较／管理不应用、精确候选应用及还原",
  );
  await select("资源部位", "事件牌");
  await page.waitForFunction(() =>
    [...document.querySelectorAll(".resource-list-heading")].some((el) =>
      el.textContent.includes("事件牌"),
    ),
  );
  await page.getByRole("button", { name: /事件牌.*20 个资源/ }).click();
  assert.equal(await page.locator(".compact-part").count(), 0);
  await page.getByRole("button", { name: /事件牌.*20 个资源/ }).click();
  await select("资源部位", "全部部位");
  await page.getByRole("button", { name: "分组浏览", exact: true }).click();
  await page
    .locator('.resource-scroll[data-layout="grid"] .resource-card')
    .first()
    .waitFor();
  await page.waitForTimeout(350);
  await page.getByRole("button", { name: "紧凑", exact: true }).click();
  await page.waitForTimeout(400);
  assert.ok((await page.evaluate(() => window.__layoutAnimations.length)) > 0);
  assert.ok(
    await page
      .locator(".compact-part")
      .first()
      .evaluate((el) => getComputedStyle(el).opacity === "1"),
  );
  await page.evaluate(() => {
    document.querySelector('button[title="分组浏览"]').click();
    setTimeout(
      () => document.querySelector('button[aria-label="紧凑"]').click(),
      20,
    );
    setTimeout(
      () => document.querySelector('button[title="分组浏览"]').click(),
      45,
    );
    setTimeout(
      () => document.querySelector('button[aria-label="紧凑"]').click(),
      65,
    );
  });
  await page.waitForTimeout(500);
  assert.equal(
    await page.locator(".resource-scroll").getAttribute("data-layout"),
    "list",
  );
  assert.equal(
    await page
      .locator(".resource-scroll")
      .getAttribute("data-layout-switching"),
    null,
  );
  assert.ok(
    await page
      .locator(".compact-part")
      .first()
      .evaluate((el) => getComputedStyle(el).opacity === "1"),
  );
  await select("预览尺寸", "大");
  await page.waitForTimeout(120);
  const rects = await page.locator(".compact-part").evaluateAll((els) =>
    els.map((el) => ({
      top: el.getBoundingClientRect().top,
      bottom: el.getBoundingClientRect().bottom,
    })),
  );
  assert.ok(rects.slice(1).every((r, i) => r.top >= rects[i].bottom - 1));
  await select("预览尺寸", "中");
  await page.setViewportSize({ width: 850, height: 905 });
  await page.screenshot({ path: path.join(output, "cards-list-narrow.png") });
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await page.setViewportSize({ width: 1232, height: 905 });
  await page.locator(".resource-scroll").evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await page.waitForTimeout(150);
  assert.ok((await page.locator(".compact-part").count()) < 25);
  await page.screenshot({ path: path.join(output, "cards-list-end.png") });
  await go("总览", "overview");
  await go("卡面", "cards");
  assert.equal(
    await page.locator(".resource-scroll").getAttribute("data-layout"),
    "list",
  );
  await go("角色", "heroes");
  assert.equal(
    await page.locator(".resource-scroll").getAttribute("data-layout"),
    "grid",
  );
  assert.equal(await page.locator(".resource-view-mode button").count(), 2);
  assert.deepEqual(
    await page.locator(".resource-view-mode button").allTextContents(),
    ["", ""],
  );
  const toolbarFonts = await page
    .locator('.resource-toolbar button[role="combobox"]')
    .evaluateAll((elements) =>
      elements.map((element) => {
        const style = getComputedStyle(element);
        return {
          label: element.getAttribute("aria-label"),
          family: style.fontFamily,
          size: style.fontSize,
          weight: style.fontWeight,
          lineHeight: style.lineHeight,
        };
      }),
    );
  writeFileSync(
    path.join(output, "toolbar-fonts.json"),
    JSON.stringify(toolbarFonts, null, 2),
  );
  const sizeFont = toolbarFonts.find((font) => font.label === "预览尺寸");
  const partFont = toolbarFonts.find((font) => font.label === "资源部位");
  for (const key of ["family", "size", "weight", "lineHeight"])
    assert.equal(sizeFont[key], partFont[key]);
  const hero = page.locator('.resource-card[data-resource-view-key="10001"]');
  await hero.locator(".resource-open").click();
  assert.equal(await page.locator(".detail-page .part-row").count(), 5);
  assert.equal(await page.locator(".detail-page .skin-group").count(), 2);
  await page.getByRole("button", { name: "按部位", exact: true }).click();
  assert.equal(await page.locator(".detail-page .skin-group").count(), 3);
  assert.deepEqual(
    (
      await page
        .locator(".detail-page .skin-group .section-heading h2")
        .allTextContents()
    ).sort(),
    ["body", "card", "item_icons"],
  );
  await page.getByRole("button", { name: "按皮肤", exact: true }).click();
  assert.equal(await page.locator(".detail-page .skin-group").count(), 2);
  await page.getByRole("button", { name: "返回列表", exact: true }).click();
  const stateFilter = async (name) => {
    await page
      .locator(".resource-toolbar")
      .getByRole("button", { name, exact: true })
      .click();
    await page.waitForTimeout(100);
  };
  await stateFilter("无 Mod");
  assert.equal(
    await page.locator(".heading-count").first().textContent(),
    "1 个资源组",
  );
  assert.equal(await page.locator(".resource-card").count(), 1);
  assert.match(
    await page.locator(".resource-card").textContent(),
    /测试角色 2/,
  );
  await stateFilter("有 Mod");
  assert.equal(
    await page.locator(".heading-count").first().textContent(),
    "43 个资源组",
  );
  const disabled = page.locator(
    '.resource-card[data-resource-view-key="11001"]',
  );
  assert.match(await disabled.textContent(), /2 个 Mod/);
  assert.equal(await disabled.getByText("已应用", { exact: true }).count(), 0);
  await stateFilter("已应用");
  assert.equal(
    await page.locator(".heading-count").first().textContent(),
    "1 个资源组",
  );
  assert.match(await hero.textContent(), /5 个部位/);
  assert.match(await hero.textContent(), /11 个 Mod/);
  await select("资源部位", "body");
  await hero.locator(".resource-open").click();
  await page.getByText("当前筛选没有匹配资源", { exact: true }).waitFor();
  await page.getByRole("button", { name: "清除筛选", exact: true }).click();
  assert.equal(await page.locator(".detail-page .part-row").count(), 5);
  await page.getByRole("button", { name: "返回列表", exact: true }).click();
  await stateFilter("已应用");
  await select("资源部位", "body");
  assert.equal(
    await page.locator(".heading-count").first().textContent(),
    "1 个资源组",
  );
  await switchLayout("紧凑", "list");
  assert.equal(
    await page.locator(".heading-count").first().textContent(),
    "0 个资源",
  );
  await page
    .locator(".resource-scroll")
    .getByText("还没有找到资源", { exact: true })
    .waitFor();
  assert.equal(await page.locator(".resource-list-position").count(), 0);
  await page.screenshot({
    path: path.join(output, "heroes-applied-part-empty.png"),
  });
  await stateFilter("全部");
  await select("资源部位", "全部部位");
  checks.push("整名角色已应用但所选部位未应用时，按部位展开显示零资源空态");
  assert.equal(
    await page.locator(".heading-count").first().textContent(),
    "134 个资源",
  );
  const headings = await page
    .locator(".resource-list-heading")
    .evaluateAll((nodes) =>
      nodes.map((node) => ({
        entity: node.classList.contains("resource-list-entity"),
        child: node.parentElement.classList.contains("resource-list-child"),
        key: JSON.parse(node.dataset.groupKey),
        label: node.querySelector("strong").textContent,
      })),
    );
  assert.deepEqual(headings[0].key, ["entity", "heroes", "10001"]);
  assert.equal(headings[0].child, false);
  assert.equal(headings[1].key[0], "skin");
  assert.equal(headings[1].label, "默认");
  assert.equal(
    await page.locator(".compact-part .part-identity .badge").count(),
    0,
  );
  const compactButton = page.getByRole("button", { name: "紧凑", exact: true });
  const skinIcon = await compactButton.locator("svg").getAttribute("class");
  await page.setViewportSize({ width: 995, height: 807 });
  await page.screenshot({
    path: path.join(output, "heroes-skin-first-995.png"),
  });
  await compactButton.click();
  await page.waitForTimeout(150);
  assert.equal(await compactButton.getAttribute("data-order"), "part");
  assert.notEqual(
    await compactButton.locator("svg").getAttribute("class"),
    skinIcon,
  );
  assert.equal(
    await page
      .locator(".resource-list-heading")
      .nth(1)
      .getAttribute("data-group-key")
      .then(JSON.parse)
      .then((key) => key[0]),
    "part",
  );
  await page.screenshot({
    path: path.join(output, "heroes-part-first-995.png"),
  });
  await compactButton.click();
  await page.waitForTimeout(120);
  assert.equal(await compactButton.getAttribute("data-order"), "skin");
  assert.equal(
    await page
      .locator(".resource-list-heading")
      .nth(1)
      .locator("strong")
      .textContent(),
    "默认",
  );
  await compactButton.click();
  await page.waitForTimeout(120);
  await page.setViewportSize({ width: 1232, height: 905 });
  checks.push(
    "角色紧凑默认实体、皮肤、部位；重复点击双向切换、图标区分、995窗口及同字体选择器",
  );
  assert.ok(
    headings.slice(1).some((heading) => !heading.entity && heading.child),
  );
  const firstPart = page.locator(".compact-part").first();
  const firstPartName = await firstPart
    .locator(".part-identity code")
    .textContent();
  assert.equal(
    await firstPart.locator(".part-identity h3").textContent(),
    resources.find((row) => row.fullName === firstPartName).resourceLabel,
  );
  assert.ok(
    (
      await page
        .locator(".compact-part .part-identity .badge")
        .allTextContents()
    ).includes("派对皮肤"),
  );
  for (const [size, thumb] of [
    ["特小", 52],
    ["小", 64],
    ["中", 76],
    ["标准", 88],
    ["大", 112],
    ["特大", 144],
  ]) {
    await select("预览尺寸", size);
    await page.waitForTimeout(130);
    assert.equal(
      await page
        .locator(".compact-part .candidate")
        .first()
        .evaluate((element) => element.getBoundingClientRect().height),
      thumb,
    );
    await noOverlap(".resource-list-position");
  }
  await select("预览尺寸", "标准");
  await page.setViewportSize({ width: 850, height: 905 });
  await page.waitForTimeout(150);
  await noOverlap(".resource-list-position");
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  );
  await page.screenshot({ path: path.join(output, "heroes-parts-narrow.png") });
  await page.setViewportSize({ width: 1232, height: 905 });
  const scroller = page.locator(".resource-scroll");
  await scroller.evaluate((element) => {
    element.scrollTop = 900;
  });
  await page.waitForTimeout(120);
  const listScroll = await scroller.evaluate((element) => element.scrollTop);
  await switchLayout("分组浏览", "grid");
  await noOverlap(".resource-row");
  await scroller.evaluate((element) => {
    element.scrollTop = 1600;
  });
  await page.waitForTimeout(120);
  const gridScroll = await scroller.evaluate((element) => element.scrollTop);
  await switchLayout("紧凑", "list");
  const restoredListScroll = await scroller.evaluate(
    (element) => element.scrollTop,
  );
  writeFileSync(
    path.join(output, "layout-scroll.json"),
    JSON.stringify({ listScroll, gridScroll, restoredListScroll }, null, 2),
  );
  assert.ok(
    Math.abs(restoredListScroll - listScroll) < 2,
    `部位浏览滚动位置恢复：预期 ${listScroll}，实际 ${restoredListScroll}`,
  );
  await switchLayout("分组浏览", "grid");
  assert.ok(
    Math.abs(
      (await scroller.evaluate((element) => element.scrollTop)) - gridScroll,
    ) < 2,
    "分组浏览滚动位置恢复",
  );
  await switchLayout("紧凑", "list");
  await go("总览", "overview");
  await go("角色", "heroes");
  assert.equal(await scroller.getAttribute("data-layout"), "list");
  await scroller.evaluate((element) => {
    element.scrollTop = 0;
  });
  await page.waitForTimeout(150);
  await page.locator(".compact-part .candidate-more").first().click();
  assert.equal(
    await page
      .locator(".detail-page .candidate")
      .first()
      .evaluate((element) => element.getBoundingClientRect().height),
    88,
  );
  await page.getByRole("button", { name: "返回列表", exact: true }).click();
  await page.screenshot({
    path: path.join(output, "heroes-parts-standard.png"),
  });
  checks.push(
    "角色分组完整统计、双皮肤/三部位详情切换、实体层级、六档候选尺寸、窄窗与虚拟行不重叠、双布局独立滚动",
  );
  await go("怪物", "monsters");
  await switchLayout("紧凑", "list");
  const entityHeads = page.locator(".resource-list-entity");
  assert.deepEqual(await entityHeads.locator("strong").allTextContents(), [
    "层级怪物 1",
    "层级怪物 2",
  ]);
  const partHeads = page.locator(".resource-list-child .resource-list-heading");
  assert.deepEqual(await partHeads.locator("strong").allTextContents(), [
    "同名部位",
    "同名部位",
  ]);
  const partKeys = await partHeads.evaluateAll((nodes) =>
    nodes.map((node) => JSON.parse(node.dataset.groupKey)),
  );
  assert.equal(JSON.parse(partKeys[0][1])[2], "20001");
  assert.equal(JSON.parse(partKeys[1][1])[2], "20002");
  await partHeads.first().click();
  assert.equal(await partHeads.first().getAttribute("aria-expanded"), "false");
  assert.equal(await partHeads.nth(1).getAttribute("aria-expanded"), "true");
  assert.deepEqual(
    await page.locator(".compact-part .part-identity code").allTextContents(),
    resources
      .filter((row) => row.category === "monsters" && row.entityId === "20002")
      .map((row) => row.fullName),
  );
  await entityHeads.first().click();
  assert.equal(await partHeads.count(), 1);
  assert.equal(await entityHeads.nth(1).getAttribute("aria-expanded"), "true");
  await entityHeads.first().click();
  assert.equal(await partHeads.first().getAttribute("aria-expanded"), "false");
  await partHeads.first().click();
  assert.equal(await page.locator(".compact-part").count(), 4);
  await noOverlap(".resource-list-position");
  await page.screenshot({
    path: path.join(output, "monsters-entity-parts.png"),
  });
  checks.push(
    "两个怪物同名部位保持实体顺序，实体/部位折叠独立，皮肤资源不跨实体混组",
  );
  await go("装扮", "cosmetics");
  await page.getByRole("button", { name: "打开鼠标", exact: true }).click();
  await page.locator(".resource-card .resource-open").first().waitFor();
  await page.locator(".resource-open").first().click();
  await page.getByRole("button", { name: "还原整组", exact: true }).click();
  await page.waitForFunction(() => window.__applyRequests.length === 3);
  assert.equal(await page.evaluate(() => window.__applyRequests[2].length), 2);
  await page.evaluate(() =>
    localStorage.setItem("apmm.resource-layout.heroes", "compact"),
  );
  await page.reload();
  await go("角色", "heroes");
  await page.locator(".resource-list-entity").first().waitFor();
  assert.equal(
    await page.locator(".resource-scroll").getAttribute("data-layout"),
    "list",
  );
  checks.push("旧角色 compact 偏好迁移为紧凑列表");
  checks.push(
    "部位过滤与折叠、列表/卡片动画、尺寸和窄窗、虚拟滚动、分类记忆、角色分组与鼠标整组回归",
  );
  await go("设置", "settings");
  assert.deepEqual(await page.getByRole("tab").allTextContents(), [
    "目录与资源",
    "外观",
    "配色",
    "工坊",
    "更新",
    "安全与维护",
    "关于",
  ]);
  assert.equal(
    await page
      .getByRole("tab", { name: "目录与资源", exact: true })
      .getAttribute("aria-selected"),
    "true",
  );
  await page.getByRole("tab", { name: "外观", exact: true }).click();
  await page.getByRole("checkbox", { name: /^减少动画/ }).check();
  await page.waitForFunction(
    () => document.documentElement.dataset.reduceMotion === "true",
  );
  await go("卡面", "cards");
  const before = await page.evaluate(() => window.__layoutAnimations.length);
  await page.getByRole("button", { name: "分组浏览", exact: true }).click();
  await page.waitForTimeout(350);
  assert.equal(
    await page.evaluate(() => window.__layoutAnimations.length),
    before,
  );
  await page.getByRole("button", { name: "紧凑", exact: true }).click();
  await page.getByRole("button", { name: "切换主题" }).click();
  await page.waitForTimeout(200);
  await page.screenshot({ path: path.join(output, "cards-list-dark.png") });
  const scrollbar = await page.locator(".resource-scroll").evaluate((el) => ({
    width: getComputedStyle(el, "::-webkit-scrollbar").width,
    track: getComputedStyle(el, "::-webkit-scrollbar-track").backgroundColor,
  }));
  assert.equal(scrollbar.width, "5px");
  assert.equal(scrollbar.track, "rgba(0, 0, 0, 0)");
  checks.push("减少动画停用布局动画、暗色主题及 5px 透明轨道滚动条");
  assert.deepEqual(errors, []);
  const report = { output, checks, errors };
  writeFileSync(
    path.join(output, "report.json"),
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report, null, 2));
} catch (error) {
  await page.screenshot({ path: path.join(output, "failed.png") });
  console.error(output);
  throw error;
} finally {
  await context.close();
}
