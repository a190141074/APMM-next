// 使用隔离浏览器与完整内置目录验收装扮导航，不写真实库或游戏目录。
import { chromium } from "playwright";
import { existsSync, mkdirSync, readFileSync, writeFileSync, cpSync } from "node:fs";
import { spawn } from "node:child_process";
import path from "node:path";
import assert from "node:assert/strict";

const work = process.env.APMM_WORK_DIR || "B:/APMM-next-work";
const output = process.env.APMM_COSMETICS_REPORT_DIR || path.join(work, "tasks/20261121-classification-shortcuts/browser");
mkdirSync(output, { recursive: true });
process.env.TEMP = path.join(work, "temp");
process.env.TMP = process.env.TEMP;
const executablePath = process.env.APMM_BROWSER || [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
].find(existsSync);
const nativeReport = process.env.APMM_NATIVE_BUILD_REPORT;
let nativeChild;
let nativeBrowser;
let nativeBuild;
let context;
let page;
if (nativeReport) {
  nativeBuild = JSON.parse(readFileSync(nativeReport, "utf8"));
  const instance = path.join(output, `native-${Date.now()}`);
  const app = path.join(instance, "app");
  cpSync(nativeBuild.payload, app, { recursive: true });
  mkdirSync(path.join(app, "data/vault"), { recursive: true });
  mkdirSync(path.join(instance, "modimg"), { recursive: true });
  writeFileSync(path.join(app, "data/library.json"), JSON.stringify({
    version: 1, heroes: {}, monsters: {}, settings: {
      updateAutoCheck: false, monitorDirectories: false, previewDownloadPrompt: false,
      modimgPath: path.join(instance, "modimg"),
    },
  }));
  const nativeEnv = {
    ...process.env, TEMP: process.env.TEMP, TMP: process.env.TMP,
    WEBVIEW2_USER_DATA_FOLDER: path.join(instance, "webview"),
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=9478 --remote-debugging-address=127.0.0.1",
  };
  nativeChild = spawn(path.join(app, "astral-mod-manager.exe"), [], {
    cwd: app, env: nativeEnv, windowsHide: true, stdio: "ignore",
  });
  // 只隐藏本次隔离实例的窗口，不寻找或操作用户正在运行的应用。
  spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", `
    Add-Type 'using System; using System.Runtime.InteropServices; public class CosmeticWindow { [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr window, int state); }';
    for ($attempt=0; $attempt -lt 100; $attempt++) {
      $instanceProcess=Get-Process -Id ${nativeChild.pid} -ErrorAction SilentlyContinue;
      if ($instanceProcess -and $instanceProcess.MainWindowHandle -ne 0) {
        [CosmeticWindow]::ShowWindow($instanceProcess.MainWindowHandle, 0) | Out-Null; break;
      }
      Start-Sleep -Milliseconds 100;
    }
  `], { env: nativeEnv, windowsHide: true, stdio: "ignore" });
  for (let attempt = 0; attempt < 80; attempt++) {
    try { nativeBrowser = await chromium.connectOverCDP("http://127.0.0.1:9478"); break; }
    catch { await new Promise((resolve) => setTimeout(resolve, 300)); }
  }
  if (!nativeBrowser) { nativeChild.kill(); throw Error("隔离原生 WebView2 未就绪"); }
  context = nativeBrowser.contexts()[0];
  page = context.pages().find((candidate) => !candidate.url().startsWith("devtools:"));
  assert.ok(page, "原生工作区页面必须存在");
  await page.waitForFunction(() => !!window.__TAURI_INTERNALS__);
} else {
  context = await chromium.launchPersistentContext(path.join(output, "profile"), {
    executablePath, headless: true, viewport: { width: 1360, height: 880 },
  });
  page = await context.newPage();
}
const checks = [];
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
const rows = JSON.parse(readFileSync(new URL("../../config/resources.json", import.meta.url), "utf8"));
const resources = rows.map((row) => ({ ...row, files: [], activeHash: null, disabled: false, originalUrl: null, originalStatus: "not-extracted" }));
if (!nativeReport)
  await page.route("**/__workspace", (route) => route.fulfill({ json: { resources, gameDir: "隔离装扮验收" } }));
await context.addInitScript(() => {
  localStorage.setItem("apmm.welcomed", "true");
  localStorage.setItem("apmm.theme", "light");
});

const fixedNav = () => page.locator('.sidebar .nav-item[title="更多"]');
const card = (key) => page.locator(`[data-cosmetic-board="${key}"] .cosmetic-board-open`);
const shortcut = (key) => page.locator(`[data-cosmetic-shortcut="${key}"]`);
const ghost = () => page.locator("[data-cosmetic-dragging]");
const hold = () => page.locator("[data-cosmetic-hold-progress]");
const drop = () => page.locator('[data-cosmetic-drop="append"]');
async function center(locator) {
  await locator.scrollIntoViewIfNeeded();
  const rect = await locator.boundingBox();
  assert.ok(rect, "目标必须可见");
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}
async function press(locator) {
  const point = await center(locator);
  await page.mouse.move(point.x, point.y);
  await page.mouse.down();
}
async function beginDrag(locator) {
  await press(locator);
  await ghost().waitFor({ state: "visible" });
  await drop().waitFor({ state: "visible" });
}
async function dropOn(locator) {
  const point = await center(locator);
  await page.mouse.move(point.x, point.y, { steps: 12 });
  await page.mouse.up();
  await ghost().waitFor({ state: "detached" });
}
async function overview() {
  await fixedNav().click();
  await card("lands").waitFor();
}
async function keys() {
  return page.locator("[data-cosmetic-shortcut]").evaluateAll((items) => items.map((item) => item.dataset.cosmeticShortcut));
}

try {
  if (nativeReport) {
    await page.evaluate(() => localStorage.setItem("apmm.welcomed", "true"));
    await page.reload();
    const snapshot = await page.evaluate(() => window.__TAURI_INTERNALS__.invoke("workspace_snapshot"));
    assert.equal(snapshot.version, nativeBuild.version);
    assert.equal(snapshot.resources.length, resources.length);
    assert.equal(snapshot.resources.reduce((sum, row) => sum + row.files.length, 0), 0);
    const matching = await page.evaluate(() => window.__TAURI_INTERNALS__.invoke("images_match_drop", {
      paths: ["B:/isolated/UT_Item_AccountBackground_71112_Max-sfw.PNG"],
    }));
    assert.equal(matching[0].target.heroId, "71212");
    assert.equal(matching[0].target.canonical, "UT_Item_AccountBackground_71112_Max-sfw");
    checks.push("发行 EXE 的真实工作区和名称匹配 IPC 保留官方身份");
  } else await page.goto(process.env.APMM_UI_URL || "http://127.0.0.1:1438/");
  await fixedNav().waitFor();
  await page.evaluate(() => localStorage.removeItem("apmm.cosmetic-shortcuts"));
  await page.reload();
  await overview();
  assert.deepEqual(await keys(), []);
  for (const label of ["地块", "骰子", "道具", "筹码", "鼠标", "地图与事件"])
    assert.equal(await page.locator(`.sidebar .nav-item[title="${label}"]`).count(), 0);
  for (const key of ["lands", "dice", "items", "chips", "cursors", "maps", "portraits", "profile-backgrounds", "card-appearance", "lobby-effects", "gacha-themes", "activities-store"])
    assert.equal(await card(key).count(), 1);
  checks.push("装扮总览覆盖大类，常驻侧栏不铺开装扮分类");
  await page.screenshot({ path: path.join(output, "cosmetics-light.png"), fullPage: true });

  await card("lands").click();
  await page.locator(".resource-page h1").filter({ hasText: "地块" }).waitFor();
  assert.ok(await page.locator(".resource-card").count());
  await page.getByRole("button", { name: "全部分类", exact: true }).click();
  await card("lands").waitFor();
  checks.push("短按进入现有地块资源页并返回大类");

  await press(card("lands"));
  await hold().waitFor({ state: "visible" });
  assert.equal(await ghost().count(), 0);
  assert.equal(await drop().count(), 0);
  await page.screenshot({ path: path.join(output, "holding-progress.png") });
  await page.mouse.up();
  await hold().waitFor({ state: "detached" });
  assert.deepEqual(await keys(), []);
  await overview();
  checks.push("未蓄满时只显示圆环，不启用拖动或投放区");

  await beginDrag(card("lands"));
  assert.equal(await drop().innerText(), "拖拽到此");
  const dropRect = await drop().boundingBox();
  const navRect = await fixedNav().boundingBox();
  assert.ok(dropRect.y + dropRect.height <= navRect.y + 1);
  const point = await center(drop());
  await page.mouse.move(point.x, point.y, { steps: 12 });
  await page.screenshot({ path: path.join(output, "drop-zone-active.png") });
  await page.mouse.up();
  await shortcut("lands").waitFor();
  assert.deepEqual(await keys(), ["lands"]);
  assert.equal(await shortcut("lands").locator(".cosmetic-shortcut-badge").count(), 1);
  assert.ok(await card("lands").count(), "完成拖动不会误打开资源页");
  checks.push("满环浮起、目标在装扮上方、投放建立带标记快捷方式");

  await beginDrag(card("lands"));
  await dropOn(drop());
  assert.deepEqual(await keys(), ["lands"]);
  await beginDrag(card("dice"));
  await page.mouse.move(1120, 80, { steps: 10 });
  await page.mouse.up();
  assert.deepEqual(await keys(), ["lands"]);
  await beginDrag(card("dice"));
  await page.keyboard.press("Escape");
  await page.mouse.up();
  assert.equal(await ghost().count(), 0);
  assert.equal(await drop().count(), 0);
  assert.deepEqual(await keys(), ["lands"]);
  checks.push("重复不增项、区域外松开和 Esc 均取消");

  await beginDrag(card("dice"));
  await dropOn(drop());
  assert.deepEqual(await keys(), ["lands", "dice"]);
  await beginDrag(shortcut("dice"));
  await dropOn(shortcut("lands"));
  assert.deepEqual(await keys(), ["dice", "lands"]);
  checks.push("侧栏快捷方式长按后可自由重排");

  await shortcut("lands").click();
  await page.locator(".resource-page h1").filter({ hasText: "地块" }).waitFor();
  assert.equal(await shortcut("lands").getAttribute("aria-current"), "page");
  await page.reload();
  await fixedNav().waitFor();
  assert.deepEqual(await keys(), ["dice", "lands"]);
  await shortcut("lands").click({ button: "right" });
  await page.getByRole("menuitem", { name: "移除快捷方式" }).click();
  assert.deepEqual(await keys(), ["dice"]);
  await page.reload();
  await fixedNav().waitFor();
  assert.deepEqual(await keys(), ["dice"]);
  checks.push("快捷点击定位同一板块、顺序刷新持久化、右键移除持久化");

  await page.getByRole("button", { name: "折叠导航" }).click();
  assert.equal(await shortcut("dice").locator(".cosmetic-shortcut-badge").count(), 1);
  await shortcut("dice").click();
  await page.locator(".resource-page h1").filter({ hasText: "骰子" }).waitFor();
  await page.getByRole("button", { name: "折叠导航" }).click();
  checks.push("折叠侧栏保留图标标记和快捷访问");

  await overview();
  await page.getByRole("button", { name: "切换主题" }).click();
  await page.screenshot({ path: path.join(output, "cosmetics-dark.png"), fullPage: true });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await beginDrag(card("chips"));
  await dropOn(drop());
  assert.deepEqual(await keys(), ["dice", "chips"]);
  checks.push("深色主题及减少动画时长按功能完整");

  const search = page.getByRole("combobox", { name: "搜索资源" });
  await shortcut("dice").click();
  await page.locator(".resource-page h1").filter({ hasText: "骰子" }).waitFor();
  await search.fill("DICE-QUERY-ONLY");
  await shortcut("chips").click();
  await page.locator(".resource-page h1").filter({ hasText: "筹码" }).waitFor();
  assert.equal(await search.inputValue(), "");
  await search.fill("CHIP-QUERY-ONLY");
  await shortcut("dice").click();
  await page.locator(".resource-page h1").filter({ hasText: "骰子" }).waitFor();
  assert.equal(await search.inputValue(), "DICE-QUERY-ONLY");
  await search.fill("");
  await overview();
  assert.equal(await search.inputValue(), "");
  checks.push("各装扮板块与总览的搜索内容分别保存");

  await card("portraits").click();
  await page.locator(".resource-page h1").filter({ hasText: "头像" }).waitFor();
  await page.getByRole("button", { name: "紧凑", exact: true }).click();
  await page.getByRole("button", { name: "全部分类", exact: true }).click();
  await card("profile-backgrounds").click();
  await page.locator(".resource-page h1").filter({ hasText: "名片与背景" }).waitFor();
  assert.equal(await page.locator(".resource-scroll").getAttribute("data-layout"), "grid");
  await page.getByRole("button", { name: "全部分类", exact: true }).click();
  await card("portraits").click();
  await page.locator(".resource-page h1").filter({ hasText: "头像" }).waitFor();
  assert.equal(await page.locator(".resource-scroll").getAttribute("data-layout"), "list");
  await page.getByRole("button", { name: "全部分类", exact: true }).click();
  checks.push("同底层分类的头像与背景各自保存布局偏好");

  await beginDrag(card("items"));
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await page.mouse.up();
  assert.equal(await ghost().count(), 0);
  assert.equal(await drop().count(), 0);
  await press(card("items"));
  await hold().waitFor({ state: "visible" });
  const origin = await center(card("items"));
  await page.mouse.move(origin.x + 15, origin.y + 15);
  await page.mouse.up();
  assert.equal(await ghost().count(), 0);
  assert.ok(await card("items").count(), "满环前移动取消后不会误打开大类");
  checks.push("失焦和未蓄满移动清除手势并抑制误点击");

  for (const reason of ["Escape", "blur", "pointercancel"]) {
    await press(card("items"));
    await hold().waitFor({ state: "visible" });
    if (reason === "Escape") await page.keyboard.press("Escape");
    else if (reason === "blur") await page.evaluate(() => window.dispatchEvent(new Event("blur")));
    else await page.evaluate(() => {
      const source = document.querySelector('[data-cosmetic-board="items"] .cosmetic-board-open');
      source.dispatchEvent(new PointerEvent("pointercancel", { pointerId: 1, bubbles: true }));
    });
    await page.mouse.up();
    assert.equal(await hold().count(), 0);
    assert.equal(await ghost().count(), 0);
    assert.ok(await card("items").count(), `${reason} 在蓄满前取消后不会误打开分类`);
  }
  checks.push("蓄满前 Esc、失焦和 pointercancel 不会在松手时误打开分类");

  await search.fill("50029");
  await search.press("Enter");
  await page.locator(".detail-page").waitFor();
  assert.match(await page.locator(".cosmetics-return").innerText(), /筹码/);
  await page.locator('[id="part-relic/UT_Relic_50029"]').waitFor();
  assert.equal(await search.inputValue(), "50029");
  checks.push("全局搜索筹码定位到装扮子板块详情");

  assert.deepEqual(errors, []);
  writeFileSync(path.join(output, "result.json"), JSON.stringify({ passed: true, mode: nativeReport ? "native-webview" : "browser", resources: resources.length, checks, errors }, null, 2));
  console.log(JSON.stringify({ passed: true, output, checks }, null, 2));
} catch (error) {
  await page.screenshot({ path: path.join(output, "failure.png"), fullPage: true });
  writeFileSync(path.join(output, "result.json"), JSON.stringify({ passed: false, checks, errors, error: String(error) }, null, 2));
  throw error;
} finally {
  if (nativeBrowser) await nativeBrowser.close();
  else await context.close();
  nativeChild?.kill();
}
