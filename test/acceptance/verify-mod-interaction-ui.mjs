// 只在隔离 Chrome 中注入虚拟工作区与 mock 延迟，不绕过真实应用锁、队列和 UI。
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer as netServer } from "node:net";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import fs from "node:fs/promises";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
// 验收输出跟随工作盘，并解析现存父目录，拒绝通过符号链接写回源码。
async function outsideSource(candidate) {
  const absolute = path.resolve(candidate);
  let existing = absolute;
  const suffix = [];
  for (;;) {
    try { existing = await fs.realpath(existing); break; }
    catch (error) {
      if (error.code !== "ENOENT") throw error;
      const parent = path.dirname(existing);
      if (parent === existing) throw error;
      suffix.unshift(path.basename(existing)); existing = parent;
    }
  }
  const resolved = path.resolve(existing, ...suffix);
  const relative = path.relative(await fs.realpath(root), resolved);
  if (!relative || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep))) {
    throw new Error("拒绝在源码目录内写入验收产物：" + resolved);
  }
  return resolved;
}
const work = await outsideSource(process.env.APMM_WORK_DIR || "B:/APMM-next-work");
const output = await outsideSource(path.join(work, "ui-verification", new Date().toISOString().replaceAll(":", "-") + "-" + randomUUID().slice(0, 8)));
const dirs = Object.fromEntries(["temp", "profile", "chrome-cache", "crashes", "vite-cache", "fixture"].map(name => [name, path.join(output, name)]));
await Promise.all(Object.values(dirs).map(dir => fs.mkdir(dir, { recursive: true })));
Object.assign(process.env, { TEMP: dirs.temp, TMP: dirs.temp, TMPDIR: dirs.temp });
const env = { ...process.env, APMM_WORK_DIR: work, APMM_VITE_CACHE_DIR: dirs["vite-cache"], APMM_PREVIEW_DATA_DIR: dirs.fixture, ASTRAL_DEV_DATA_DIR: dirs.fixture, APMM_PREVIEW_ROOT: dirs.fixture, APMM_ASSET_VALIDATION_DIR: dirs.fixture };
const require = createRequire(import.meta.url);
const { chromium } = await import("playwright");
const chrome = ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe"].find(p => require("node:fs").existsSync(p));
assert.ok(chrome, "需要系统 Chrome；不下载浏览器或安装新包");
const hash = n => String(n).repeat(64);
const picture = (name, color) => "data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120"><rect width="120" height="120" rx="8" fill="' + color + '"/><circle cx="60" cy="45" r="26" fill="white" opacity=".4"/><text x="60" y="105" text-anchor="middle" fill="white" font-size="13">' + name + '</text></svg>');
function resource(i, category = "cards", section = "hand") {
  const canonical = category === "cards" ? "UT_HandCard_" + (10001 + i) : "UI_Cursor_" + section;
  return { key: section + "/" + canonical, category, entityId: category === "cards" ? String(10001 + i) : "cursor-fixture", entityName: category === "cards" ? "验证卡面 " + (i + 1) : "验证鼠标", nameKnown: true, aliases: [], section, sectionLabel: category === "cards" ? "手牌" : section === "up" ? "抬起" : "按下", resourceLabel: section, variantKey: "default", variantLabel: "默认", variantOrder: 0, canonical, groupKey: category === "cards" ? canonical : "cursor-fixture", fullName: canonical, applicationSlot: canonical, originalUrl: picture("原版", "#657eae"), originalStatus: "ready", files: Array.from({ length: i === 0 ? 5 : 3 }, (_, f) => ({ hash: hash(f + 1), sourceName: "候选" + (f + 1) + ".png", path: picture("候选" + (f + 1), ["#a677ae", "#438d89", "#ac8258"][f % 3]) })), activeHash: hash(1), disabled: false };
}
const resources = [...Array.from({ length: 100 }, (_, i) => resource(i)), resource(0, "cursors", "up"), resource(1, "cursors", "down")];
assert.ok(resources.every(r => r.key === r.section + "/" + r.canonical));
await fs.writeFile(path.join(output, "fixture.json"), JSON.stringify({ resources, gameDir: null }, null, 2));
const report = { output, startedAt: new Date().toISOString(), chrome, node: process.version, fixtureRows: resources.length, checks: [], console: [], pageErrors: [], network: [], infrastructure: {}, limitations: ["浏览器 mock 验证，不覆盖 Tauri IPC、磁盘提交耗时或真实游戏部署", "可控延迟与失败仅注入 mockCall 的 resources_apply 入口；应用锁、队列及 UI 使用项目真实实现", "headless Chrome 与虚拟 SVG 不代表真实大图解码性能或人工视觉验收"] };
const sourceFiles = ["src-ui/core/services/app.ts", "src-ui/core/ipc/mock.ts", "src-ui/core/domain/resourceApply.ts", "src-ui/hooks/useApp.ts", "src-ui/hooks/useResourceActions.tsx", "src-ui/hooks/useResourceDetailMotion.ts", "src-ui/hooks/useAppearance.tsx", "src-ui/modules/ResourcePage.tsx", "src-ui/modules/ResourceDetail.tsx", "src-ui/modules/ResourceCandidateRow.tsx", "src-ui/resource-feedback.css"];
async function fingerprints() {
  return Object.fromEntries(await Promise.all(sourceFiles.map(async file => [file, createHash("sha256").update(await fs.readFile(path.join(root, file))).digest("hex")])));
}
async function directorySize(dir) {
  let bytes = 0, files = 0, skippedLinks = 0;
  for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const target = path.join(dir, entry.name), stat = await fs.lstat(target).catch(() => null);
    if (!stat) continue;
    if (stat.isSymbolicLink()) { skippedLinks++; continue; }
    if (stat.isDirectory()) { const next = await directorySize(target); bytes += next.bytes; files += next.files; skippedLinks += next.skippedLinks; }
    else { bytes += stat.size; files++; }
  }
  return { bytes, files, skippedLinks };
}
async function space() {
  const stat = await fs.statfs(work);
  return { at: new Date().toISOString(), drive: path.parse(work).root, freeBytes: stat.bavail * stat.bsize, totalBytes: stat.blocks * stat.bsize, output: await directorySize(output), work: await directorySize(work) };
}
report.spaceBefore = await space();
let service, context, page, serviceExit, serviceLog = "", instrumentationHits = 0;
function log(line) { serviceLog += line; }
async function startService() {
  const probe = netServer();
  await new Promise((resolve, reject) => { probe.once("error", reject); probe.listen(0, "127.0.0.1", resolve); });
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const worker = 'const { createServer } = await import("vite"); const server = await createServer({ configLoader: "runner", server: { host: "127.0.0.1", port: Number(process.env.APMM_VERIFY_PORT), strictPort: true } }); process.on("message", async message => { if (message === "shutdown") { await server.close(); process.exit(0); } }); await server.listen(); process.send({ ready: true });';
  service = spawn(process.execPath, ["--input-type=module", "-e", worker], { cwd: root, env: { ...env, APMM_VERIFY_PORT: String(port) }, stdio: ["ignore", "pipe", "pipe", "ipc"], windowsHide: true });
  service.stdout.on("data", data => log(data.toString()));
  service.stderr.on("data", data => log(data.toString()));
  serviceExit = new Promise(resolve => service.once("exit", (code, signal) => resolve({ code, signal })));
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error("隔离 Vite 启动超时")), 45000);
    service.once("message", message => { if (message.ready) { clearTimeout(timer); resolve(); } });
    service.once("error", error => { clearTimeout(timer); reject(error); });
    service.once("exit", code => { clearTimeout(timer); reject(Error("Vite 提前退出 " + code)); });
  });
  report.infrastructure.service = { pid: service.pid, port, url: "http://127.0.0.1:" + port, ownService: true };
  return report.infrastructure.service.url;
}
function installProbe() {
  localStorage.clear();
  localStorage.setItem("apmm.welcomed", "true");
  localStorage.setItem("apmm.reduce-motion", "false");
  localStorage.setItem("apmm.resource-layout.cards", "list");
  localStorage.setItem("apmm.resource-layout.cursors", "list");
  const gates = new Map(), animations = [];
  const probe = window.__modInteraction = { requests: [], animations, native: null,
    beforeApply(items) {
      const request = { id: this.requests.length + 1, items: structuredClone(items), enteredAt: performance.now(), outcome: "waiting" };
      this.requests.push(request);
      return new Promise((resolve, reject) => gates.set(request.id, { request, resolve, reject }));
    },
    release(id, fail = false) {
      const gate = gates.get(id);
      if (!gate) throw Error("夹具请求不存在 " + id);
      gates.delete(id); gate.request.outcome = fail ? "injected-failure" : "released"; gate.request.releasedAt = performance.now();
      if (fail) gate.reject(Error("验证夹具：模拟应用失败")); else gate.resolve();
    },
    async snapshot() {
      const { resourceApplyState } = await import("/src-ui/core/services/app.ts");
      const { demo } = await import("/src-ui/core/ipc/mock.ts");
      return { state: resourceApplyState.getSnapshot(), active: Object.fromEntries(demo.resources.map(r => [r.key, r.activeHash])), revision: demo.revision, requests: this.requests, animations: animations.map(({ animation, ...entry }) => ({ ...entry, playState: animation.playState })) };
    }
  };
  const originalAnimate = Element.prototype.animate;
  Element.prototype.animate = function(frames, options) {
    const animation = originalAnimate.call(this, frames, options);
    if (this.classList.contains("resource-page")) {
      const entry = { id: animations.length + 1, frames: structuredClone(frames), options: structuredClone(options), startedAt: performance.now(), animation, events: [] };
      animations.push(entry);
      const cancel = animation.cancel.bind(animation);
      animation.cancel = () => { const style = getComputedStyle(this); entry.events.push({ type: "cancel", at: performance.now(), opacity: style.opacity, transform: style.transform }); cancel(); };
      animation.addEventListener("finish", () => entry.events.push({ type: "finish", at: performance.now() }));
    }
    return animation;
  };
}
const cardKey = resources[0].key, secondKey = resources[1].key, cursorKey = resources[100].key;
const row = key => page.locator('[id="list-part-' + key + '"]');
const detailRow = key => page.locator('[id="part-' + key + '"]');
const candidate = (locator, n = 2) => locator.locator(".candidate-apply").nth(n);
const back = () => page.locator(".detail-back");
const snapshot = () => page.evaluate(() => window.__modInteraction.snapshot());
async function waitIdle() { await page.waitForFunction(async () => (await window.__modInteraction.snapshot()).state.pending === 0); }
async function waitRequests(n) { await page.waitForFunction(n => window.__modInteraction.requests.length === n, n); }
async function release(id, fail = false) { await page.evaluate(({ id, fail }) => window.__modInteraction.release(id, fail), { id, fail }); }
async function go(name, route) {
  if (route === "cursors") {
    await page.locator('.nav-item[title="装扮"]').click();
    await page.locator('main[data-route="cosmetics"]').waitFor();
    await page.getByRole("button", { name: "打开鼠标", exact: true }).click();
    await page.locator('[data-cosmetic-board="cursors"]').waitFor({ state: "detached" });
  } else {
    await page.locator(".nav-item").filter({ hasText: name }).first().click();
    await page.locator('main[data-route="' + route + '"]').waitFor();
  }
  await page.waitForFunction(() => { const main = document.querySelector("main"); return main && getComputedStyle(main).pointerEvents !== "none" && main.getAnimations().every(a => a.playState !== "running"); });
}
async function reset(name = "卡面", route = "cards") {
  await page.setViewportSize({ width: 1232, height: 905 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(report.infrastructure.service.url);
  await page.locator(".nav-item").filter({ hasText: "卡面" }).first().waitFor();
  assert.equal(await page.evaluate(async () => (await import("/src-ui/core/ipc/transport.ts")).native), false);
  await go(name, route);
  await page.getByRole("button", { name: "列表模式", exact: true }).click();
  await page.locator('.resource-scroll[data-layout="list"]').waitFor();
  await page.locator(".compact-part").first().waitFor();
}
async function evidence(name) {
  const file = name + ".png";
  await page.screenshot({ path: path.join(output, file), fullPage: true });
  const state = await snapshot();
  await fs.writeFile(path.join(output, name + ".json"), JSON.stringify(state, null, 2));
  return file;
}
async function check(id, task) {
  const entry = { id, startedAt: new Date().toISOString(), status: "running" };
  report.checks.push(entry);
  try { entry.details = await task(); entry.status = "passed"; }
  catch (error) { entry.status = "failed"; entry.error = error.stack || String(error); try { entry.evidence = await evidence(id + "-failed"); } catch (e) { entry.captureError = String(e); } }
  entry.finishedAt = new Date().toISOString();
  console.log(entry.status.toUpperCase() + " " + id);
}
async function assertActive(locator, n) { assert.equal(await candidate(locator, n).getAttribute("aria-pressed"), "true"); }
async function open(locator) { await locator.locator(".candidate-more").focus(); await page.keyboard.press("Enter"); await page.locator(".detail-page").waitFor(); }
async function close() { await back().click(); await page.locator(".detail-page").waitFor({ state: "detached" }); }
try {
  report.sourcesBefore = await fingerprints();
  const url = await startService();
  context = await chromium.launchPersistentContext(dirs.profile, { executablePath: chrome, headless: true, viewport: { width: 1232, height: 905 }, env, args: ["--disk-cache-dir=" + dirs["chrome-cache"], "--crash-dumps-dir=" + dirs.crashes, "--disable-crash-reporter", "--disable-background-networking", "--disable-component-update", "--disable-sync", "--no-default-browser-check"] });
  report.infrastructure.browser = context.browser()?.version();
  await context.addInitScript(installProbe);
  await context.route("**/*", async route => {
    const request = route.request(), parsed = new URL(request.url());
    if (parsed.origin !== url) { report.network.push({ url: request.url(), action: "blocked-external" }); return route.abort(); }
    if (parsed.pathname === "/__workspace") { report.network.push({ url: request.url(), action: "fixture" }); return route.fulfill({ json: { resources, gameDir: null } }); }
    if (/^\/__(preview|mod)\//.test(parsed.pathname)) { report.network.push({ url: request.url(), action: "blocked-file-preview" }); return route.abort(); }
    if (parsed.pathname === "/src-ui/core/ipc/mock.ts") {
      const response = await route.fetch(), body = await response.text();
      const signature = /export async function mockCall\(command, args = \{\}\) \{/;
      assert.match(body, signature, "Vite mock 导出签名变化，拒绝静默跳过夹具注入");
      instrumentationHits++;
      return route.fulfill({ response, body: body.replace(signature, '$&\n  if (command === IPC.resources_apply) await window.__modInteraction.beforeApply(args.items);') });
    }
    return route.continue();
  });
  page = context.pages()[0] || await context.newPage();
  page.setDefaultTimeout(12000);
  page.on("console", message => report.console.push({ type: message.type(), text: message.text(), at: new Date().toISOString() }));
  page.on("pageerror", error => report.pageErrors.push(error.stack || error.message));

  await check("01-delay-deduplicate-independent-slot", async () => {
    await reset();
    await candidate(row(cardKey)).evaluate(button => { button.click(); button.click(); button.closest("article").querySelector(".candidate-apply").click(); });
    await waitRequests(1);
    await page.waitForTimeout(250);
    let state = await snapshot();
    assert.equal(state.active[cardKey], hash(1)); assert.equal(state.state.pending, 1);
    assert.equal(state.state.pendingTargets[cardKey], hash(2));
    await assertActive(row(cardKey), 1);
    assert.equal(await candidate(row(cardKey)).getAttribute("aria-pressed"), "false");
    assert.ok(await row(cardKey).locator(".candidate-apply").evaluateAll(buttons => buttons.every(b => b.disabled)));
    assert.equal(await row(cardKey).locator(".candidate-strip").getAttribute("aria-busy"), "true");
    assert.ok(await row(cardKey).locator('[role="status"]').isVisible());
    assert.ok(await row(cardKey).locator(".candidate-pending-overlay").isVisible());
    assert.ok(await candidate(row(secondKey)).isEnabled());
    await evidence("01-delayed-list");
    await candidate(row(secondKey)).click();
    state = await snapshot(); assert.equal(state.state.pending, 2); assert.equal(state.requests.length, 1);
    await release(1); await waitRequests(2); await release(2); await waitIdle();
    await page.waitForFunction(key => document.getElementById("list-part-" + key)?.querySelectorAll(".candidate-apply")[2].getAttribute("aria-pressed") === "true", cardKey);
    state = await snapshot(); assert.equal(state.requests.length, 2); assert.equal(state.active[secondKey], hash(2));
    return { sameSlotRequests: 1, acceptedIndependentOperationWhilePending: true, evidence: "01-delayed-list.png" };
  });
  await check("02-failure-retry-null-restore", async () => {
    await reset(); await candidate(row(cardKey)).click(); await waitRequests(1); await release(1, true); await waitIdle();
    await page.getByText("验证夹具：模拟应用失败", { exact: false }).first().waitFor();
    assert.equal((await snapshot()).active[cardKey], hash(1)); await assertActive(row(cardKey), 1);
    assert.ok(await candidate(row(cardKey)).isEnabled()); await evidence("02-failure-retryable");
    await candidate(row(cardKey)).click(); await waitRequests(2); await release(2); await waitIdle();
    assert.equal((await snapshot()).active[cardKey], hash(2));
    await candidate(row(cardKey), 0).click(); await waitRequests(3);
    const pending = await snapshot(); assert.ok(Object.hasOwn(pending.state.pendingTargets, cardKey)); assert.equal(pending.state.pendingTargets[cardKey], null);
    assert.equal(pending.active[cardKey], hash(2)); await assertActive(row(cardKey), 2);
    assert.match(await row(cardKey).locator('[role="status"]').innerText(), /还原处理中/);
    await evidence("02-null-restore-pending"); await release(3); await waitIdle();
    assert.equal((await snapshot()).active[cardKey], null);
    await page.waitForFunction(key => document.getElementById("list-part-" + key)?.querySelector(".candidate-apply").getAttribute("aria-pressed") === "true", cardKey);
    return { retrySucceeded: true, nullTargetLocked: true };
  });
  await check("03-list-detail-group-shared-pending", async () => {
    await reset("鼠标", "cursors"); await candidate(row(cursorKey)).click(); await waitRequests(1); await open(row(cursorKey));
    const groupApply = page.getByRole("button", { name: "应用整组候选", exact: true });
    const groupRestore = page.getByRole("button", { name: "还原整组", exact: true });
    assert.ok(await groupApply.isDisabled()); assert.ok(await groupRestore.isDisabled());
    assert.equal(await detailRow(cursorKey).locator(".candidate-strip").getAttribute("aria-busy"), "true");
    assert.match(await page.locator(".resource-group-status").innerText(), /本组资源处理中/);
    await close(); assert.equal(await row(cursorKey).getAttribute("data-applying"), "true"); await open(row(cursorKey));
    await release(1); await waitIdle(); assert.ok(await groupApply.isEnabled());
    await groupApply.evaluate(button => { button.click(); button.click(); }); await waitRequests(2);
    let state = await snapshot(); assert.equal(state.requests[1].items.length, 2); assert.equal(state.state.pending, 1); assert.equal(Object.keys(state.state.pendingTargets).length, 2);
    assert.ok(await groupRestore.isDisabled()); await evidence("03-group-pending");
    await close(); assert.equal(await page.locator('.compact-part[data-applying="true"]').count(), 2);
    await open(row(cursorKey)); await release(2); await waitIdle();
    await groupRestore.evaluate(button => { button.click(); button.click(); }); await waitRequests(3);
    state = await snapshot(); assert.ok(state.requests[2].items.every(item => item.hash === null)); assert.equal(Object.keys(state.state.pendingTargets).length, 2);
    await release(3); await waitIdle(); state = await snapshot(); assert.ok(resources.slice(100).every(r => state.active[r.key] === null));
    return { requestCount: state.requests.length, groupOperationCount: 1, groupSlots: 2 };
  });
  await check("04-page-multiselect-shared-helper", async () => {
    await reset(); await row(cardKey).locator(".list-select").click(); await row(secondKey).locator(".list-select").click();
    const restore = page.locator(".resource-page > .selectionbar > button").first();
    assert.equal(await restore.innerText(), "还原所选（2 个资源）");
    await restore.evaluate(button => { button.click(); button.click(); }); await waitRequests(1);
    const state = await snapshot(); assert.equal(state.requests[0].items.length, 2); assert.ok(state.requests[0].items.every(item => item.hash === null));
    assert.equal(state.state.pending, 1); assert.equal(Object.keys(state.state.pendingTargets).length, 2);
    assert.ok(await restore.isDisabled()); assert.equal(state.active[cardKey], hash(1));
    assert.ok(await candidate(row(resources[2].key)).isEnabled()); await evidence("04-multiselect-pending");
    await release(1); await waitIdle(); assert.equal((await snapshot()).active[cardKey], null);
    return { sharedPending: true, duplicateRequests: 0 };
  });
  await check("05-scroll-keyboard-focus-rapid-reversal-unmount", async () => {
    await reset(); const scroller = page.locator(".resource-scroll"); await scroller.evaluate(el => { el.scrollTop = 1800; });
    await page.waitForFunction(() => [...document.querySelectorAll(".candidate-more")].some(b => { const r = b.getBoundingClientRect(), s = b.closest(".resource-scroll").getBoundingClientRect(); return r.top >= s.top && r.bottom <= s.bottom; }));
    const identity = await page.evaluate(() => { const b = [...document.querySelectorAll(".candidate-more")].find(b => { const r = b.getBoundingClientRect(), s = b.closest(".resource-scroll").getBoundingClientRect(); return r.top >= s.top && r.bottom <= s.bottom; }); return { rowId: b.closest("article").id, label: b.getAttribute("aria-label"), top: document.querySelector(".resource-scroll").scrollTop }; });
    const opener = page.getByRole("button", { name: identity.label, exact: true }); await opener.focus(); await page.keyboard.press("Enter");
    assert.ok(await back().evaluate(el => document.activeElement === el)); assert.ok(await page.locator(".compact-part").count() < 25);
    await page.keyboard.press("Enter"); await page.locator(".detail-page").waitFor({ state: "detached" });
    assert.ok(await opener.evaluate(el => document.activeElement === el)); assert.ok(Math.abs(await scroller.evaluate(el => el.scrollTop) - identity.top) <= 1);
    await page.evaluate(async label => { for (let i = 0; i < 5; i++) { [...document.querySelectorAll(".candidate-more")].find(b => b.getAttribute("aria-label") === label).click(); await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve)))); document.querySelector(".detail-back").click(); await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve)))); } }, identity.label);
    await page.waitForTimeout(220);
    let state = await snapshot(); const cancelled = state.animations.filter(a => a.events.some(e => e.type === "cancel"));
    assert.ok(cancelled.length >= 5);
    const resumed = state.animations.slice(1).filter((a, i) => {
      const prior = state.animations[i].events.find(e => e.type === "cancel");
      return prior && Number(prior.opacity) > .78 && Number(prior.opacity) < 1 && Math.abs(Number(a.frames[0].opacity) - Number(prior.opacity)) < .001;
    });
    assert.ok(resumed.length >= 3, "快速反向应接续上一次取消前的中间帧");
    assert.equal(await page.locator(".detail-page").count(), 0); assert.ok(Math.abs(await scroller.evaluate(el => el.scrollTop) - identity.top) <= 1);
    assert.ok(await opener.evaluate(el => document.activeElement === el)); await evidence("05-return-focus-scroll");
    await opener.evaluate(button => button.click());
    await page.locator(".nav-item").filter({ hasText: "总览" }).first().evaluate(button => button.click());
    await page.locator('main[data-route="overview"]').waitFor(); await page.waitForTimeout(220);
    state = await snapshot(); assert.ok(state.animations.every(a => a.playState !== "running"));
    return { scrollTop: identity.top, restoredFocus: identity.label, cancelledAnimations: cancelled.length, noRunningAfterUnmount: true };
  });
  await check("06-system-reduced-motion-and-live-cancel", async () => {
    await reset(); await row(cardKey).locator(".candidate-more").evaluate(button => button.click());
    assert.ok((await snapshot()).animations.some(a => a.playState === "running"));
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.waitForFunction(() => window.__modInteraction.animations.every(a => a.animation.playState !== "running"));
    assert.ok((await snapshot()).animations.some(a => a.events.some(e => e.type === "cancel")));
    const count = (await snapshot()).animations.length; await close(); await open(row(cardKey));
    assert.equal((await snapshot()).animations.length, count);
    await candidate(detailRow(cardKey)).click(); await waitRequests(1);
    assert.equal(await detailRow(cardKey).locator(".resource-pending-spinner").first().evaluate(el => getComputedStyle(el).animationName), "none");
    await evidence("06-system-reduced-pending"); await release(1); await waitIdle();
    return { liveAnimationCancelled: true, subsequentDetailAnimations: 0, spinnerStatic: true };
  });
  await check("07-appearance-setting-reduced-motion", async () => {
    await reset(); await go("设置", "settings"); await page.getByRole("tab", { name: "外观", exact: true }).click();
    await page.getByRole("checkbox", { name: /^减少动画/ }).check();
    await page.waitForFunction(() => document.documentElement.dataset.reduceMotion === "true");
    await go("卡面", "cards"); await open(row(cardKey)); await close();
    assert.equal((await snapshot()).animations.length, 0);
    await candidate(row(cardKey)).click(); await waitRequests(1);
    assert.equal(await row(cardKey).locator(".resource-pending-spinner").first().evaluate(el => getComputedStyle(el).animationName), "none");
    await evidence("07-setting-reduced-pending"); await release(1); await waitIdle();
    return { source: "外观设置 checkbox → appearance context → html[data-reduce-motion]", detailAnimations: 0, spinnerStatic: true };
  });
  await check("08-narrow-list-detail-no-overflow", async () => {
    await reset("鼠标", "cursors"); await candidate(row(cursorKey)).click(); await waitRequests(1);
    const measurements = [];
    for (const width of [850, 680]) {
      await page.setViewportSize({ width, height: 905 });
      const measure = () => page.evaluate(() => [document.documentElement, ...document.querySelectorAll("main, .cosmetics-page, .resource-page, .resource-scroll, .detail-page, .detail-scroll, .selectionbar")].filter(el => el.getBoundingClientRect().width > 0 && !el.closest('[hidden]')).map(el => ({ selector: el.tagName.toLowerCase() + "." + String(el.className).replaceAll(" ", "."), clientWidth: el.clientWidth, scrollWidth: el.scrollWidth })));
      const list = await measure(); await evidence("08-narrow-list-" + width); await open(row(cursorKey));
      await page.waitForTimeout(180);
      const detail = await measure(); measurements.push({ width, list, detail }); await evidence("08-narrow-detail-" + width);
      assert.ok([...list, ...detail].every(box => box.scrollWidth <= box.clientWidth + 1), JSON.stringify(measurements)); await close();
    }
    await release(1); await waitIdle(); return measurements;
  });
  await check("09-browser-errors-and-fixture-boundary", async () => {
    assert.ok(instrumentationHits >= 8); assert.equal(report.pageErrors.length, 0, JSON.stringify(report.pageErrors));
    assert.equal(report.network.filter(r => r.action === "blocked-file-preview").length, 0);
    assert.ok(report.network.filter(r => r.action === "fixture").length >= 8);
    return { instrumentationHits, fixtureLoads: report.network.filter(r => r.action === "fixture").length, externalRequestsBlocked: report.network.filter(r => r.action === "blocked-external").length };
  });
} catch (error) {
  report.infrastructure.error = error.stack || String(error);
  if (page) await evidence("infrastructure-failed").catch(() => {});
} finally {
  if (context) await context.close().catch(error => { report.infrastructure.browserCloseError = String(error); });
  if (service && service.exitCode === null) {
    service.send("shutdown");
    let timer; const graceful = await Promise.race([serviceExit, new Promise(resolve => { timer = setTimeout(() => resolve(null), 10000); })]); clearTimeout(timer);
    if (!graceful) { service.kill(); report.infrastructure.serviceForcedTermination = true; }
    report.infrastructure.serviceExit = graceful || await serviceExit;
  }
  report.instrumentationHits = instrumentationHits;
  report.sourcesAfter = await fingerprints().catch(error => ({ error: String(error) }));
  report.sourceChangedDuringRun = Object.keys(report.sourcesBefore || {}).filter(file => report.sourcesBefore[file] !== report.sourcesAfter[file]);
  report.finishedAt = new Date().toISOString();
  report.passed = !report.infrastructure.error && report.checks.length === 9 && report.checks.every(c => c.status === "passed") && report.sourceChangedDuringRun.length === 0;
  await fs.writeFile(path.join(output, "vite.log"), serviceLog);
  await fs.writeFile(path.join(output, "browser-console.json"), JSON.stringify(report.console, null, 2));
  report.spaceAfter = await space();
  await fs.writeFile(path.join(output, "report.json"), JSON.stringify(report, null, 2));
  await fs.writeFile(path.join(output, "space.json"), JSON.stringify({ before: report.spaceBefore, after: report.spaceAfter }, null, 2));
  console.log(JSON.stringify({ output, passed: report.passed, checks: report.checks.map(({ id, status }) => ({ id, status })), spaceAfter: report.spaceAfter, infrastructure: report.infrastructure }, null, 2));
  if (!report.passed) process.exitCode = 1;
}
