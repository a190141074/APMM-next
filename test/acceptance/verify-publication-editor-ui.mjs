// 隔离浏览器验收：真实 CandidateInfoEditor / CandidatePublicationEditor / Modal / PublicationDetails，mock 仅限 IPC 与父层数据边界。
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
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
const outputRoot = await outsideSource(path.join(work, "author-ui", "integrated-editor"));
const runId = new Date().toISOString().replaceAll(":", "-") + "-" + randomUUID().slice(0, 8);
const output = await outsideSource(path.join(outputRoot, runId));
const fixture = path.join(output, "fixture");
const dirs = { temp: path.join(output, "temp"), profile: path.join(output, "chrome-profile"), cache: path.join(output, "vite-cache"), evidence: path.join(output, "evidence") };
await Promise.all([outputRoot, fixture, ...Object.values(dirs)].map((p) => fs.mkdir(p, { recursive: true })));
Object.assign(process.env, { TEMP: dirs.temp, TMP: dirs.temp, TMPDIR: dirs.temp, APMM_WORK_DIR: output, APMM_VITE_CACHE_DIR: dirs.cache });
const require = createRequire(import.meta.url);
const { chromium } = await import("playwright");
const chrome = ["C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "C:/Program Files/Microsoft/Edge/Application/msedge.exe"].find((p) => require("node:fs").existsSync(p));
const report = { runId, output, startedAt: new Date().toISOString(), browser: chrome || null, node: process.version, scope: "真实 React 组件与 Radix Dialog；仅 IPC/service、父层 hooks 和 DTO 边界使用隔离夹具", checks: [], defects: [], console: [], pageErrors: [], blockedExternalRequests: [], infrastructure: {}, limitations: ["隔离浏览器与 mock IPC，不验证 Rust/Tauri 序列化、文件系统写入或真实系统文件选择器", "临时 DTO 类型夹具只描述本验收所需字段，不替代父层生成 DTO", "未运行全量 tsc、Vitest 或 production build，按请求留给父层"] };
const sourceFiles = ["src-ui/modules/ResourceFileActions.tsx", "src-ui/modules/CandidateInfoEditor.tsx", "src-ui/modules/CandidatePublicationEditor.tsx", "src-ui/shared/Ui.tsx", "src-ui/shared/PublicationDetails.tsx", "src-ui/shared/PublicationPartsEditor.tsx", "src-ui/core/domain/candidateInfoEdit.ts"];
async function fingerprints() { return Object.fromEntries(await Promise.all(sourceFiles.map(async (file) => [file, createHash("sha256").update(await fs.readFile(path.join(root, file))).digest("hex")]))); }
async function dirSize(dir) { let bytes = 0, files = 0; for (const entry of await fs.readdir(dir, { withFileTypes: true }).catch(() => [])) { const p = path.join(dir, entry.name); if (entry.isDirectory()) { const child = await dirSize(p); bytes += child.bytes; files += child.files; } else if (entry.isFile()) { const s = await fs.stat(p).catch(() => null); if (s) { bytes += s.size; files++; } } } return { bytes, files }; }
const space = async () => ({ output: await dirSize(outputRoot), freeBytes: await fs.statfs(work).then((s) => s.bavail * s.bsize).catch(() => null) });
report.spaceBefore = await space();
report.sourcesBefore = await fingerprints();
const fixtureSources = {
  "index.html": "<!doctype html><html lang=\"zh-CN\"><head><meta charset=\"UTF-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><title>publication editor acceptance</title></head><body><div id=\"root\"></div><script type=\"module\" src=\"./main.tsx\"></script></body></html>",
  "contract.d.ts": [
    "// 外置验收专用类型契约；不参与 generated DTO 生成或生产编译。",
    "export interface PublicationPart { id: string; title: string; description: string; parentId: string | null }",
    "export interface PublicationImage { sha256: string; name: string }",
    "export interface PublicationInfo { title: string; description: string; readme: string; parts: PublicationPart[]; images: PublicationImage[] }",
    "export interface CandidateInfo { provenance: { author: string; authorUrls: string[]; artist: string; artistUrls: string[]; sourceUrl: string; version: string; publication: PublicationInfo | null; partId: string }; note: string }",
  ].join("\n"),
  "runtime.ts": [
    "export const runtime = { initialInfo: null as any, persistedInfo: null as any, saveMode: 'success', pickerMode: 'fail', addImageMode: 'success', saved: [] as any[], saveCalls: 0, pendingPick: null as any, pendingImage: null as any, closeCount: 0, imageCalls: [] as string[], actionBusy: false, notice: '' };",
    "if (typeof window !== 'undefined') window.__acceptance = runtime;",
    "export const copy = (value: any) => structuredClone(value);",
    "export function makeImage(name: string) { return { sha256: 'fixture-hash-' + runtime.imageCalls.length, name }; }",
  ].join("\n"),
  "mock-app.ts": [
    "import { runtime } from './runtime';",
    "export const appService = { chooseFiles: async (kind: string) => { if (kind !== 'images') throw new Error('非图片选择'); if (runtime.pickerMode === 'fail') throw new Error('模拟选择图片失败'); if (runtime.pickerMode === 'deferred') return await new Promise<any>((resolve, reject) => { runtime.pendingPick = { resolve: (v: any) => { runtime.pendingPick = null; resolve(v); }, reject: (e: any) => { runtime.pendingPick = null; reject(e); } }; }); return ['F:/fixture/cover.png']; } };",
  ].join("\n"),
  "mock-publication.ts": [
    "import { runtime, makeImage } from './runtime';",
    "const svg = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"80\" height=\"60\"><rect width=\"80\" height=\"60\" fill=\"#526c9b\"/></svg>');",
    "export const publicationService = { image: async (_hash: string) => svg, addImage: async (file: string) => { runtime.imageCalls.push(file); if (runtime.addImageMode === 'fail') throw new Error('模拟图片入库失败'); if (runtime.addImageMode === 'deferred') return await new Promise<any>((resolve, reject) => { runtime.pendingImage = { resolve: (v: any) => { runtime.pendingImage = null; resolve(v); }, reject: (e: any) => { runtime.pendingImage = null; reject(e); } }; }); return makeImage(file.split(/[\\/]/).pop() || 'cover.png'); } };",
  ].join("\n"),
  "mock-candidate-info.ts": [
    "import { runtime, copy } from './runtime';",
    "export const candidateInfoService = { save: async (_args: any, base: any, draft: any) => { runtime.saveCalls++; runtime.saved.push({ base: copy(base), draft: copy(draft) }); if (runtime.saveMode === 'fail') throw new Error('模拟保存失败'); runtime.persistedInfo = copy(draft); return { saved: true, info: copy(draft), proposed: copy(draft), conflicts: [] }; } };",
  ].join("\n"),
  "mock-hooks.tsx": [
    "import React from 'react';",
    "import { runtime } from './runtime';",
    "export const useImage = () => (_path: any) => '';",
    "export const useWorkspace = () => ({ data: { resources: [] } });",
    "export const useActions = () => ({ api: { command: async () => null, task: async () => null, saveFile: async () => null, openExternal: async () => null }, act: async (fn: any, success?: string) => { runtime.actionBusy = true; try { const v = await fn(); runtime.notice = success || ''; return v; } catch (error: any) { runtime.notice = error?.message || String(error); return null; } finally { runtime.actionBusy = false; } }, busy: runtime.actionBusy, notice: runtime.notice });",
  ].join("\n"),
  "mock-resources.ts": [
    "export const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);",
    "export const slotOfResource = (r: any) => r;",
    "export const storageCategory = (r: any) => r.category;",
  ].join("\n"),
  "mock-candidate-domain.ts": [
    "export const candidateName = (name: string) => name;",
    "export const candidateExportName = (name: string) => name + '.png';",
    "export const normalizedCandidateInfo = (info: any) => ({ provenance: { author: '', authorUrls: [], artist: '', artistUrls: [], sourceUrl: '', version: '', publication: null, partId: '', ...info?.provenance }, note: info?.note || '' });",
  ].join("\n"),
  "mock-children.tsx": [
    "import React from 'react';",
    "export function CandidateComparison() { return <div data-testid=\"comparison-boundary\" />; }",
    "export function ResourceSlotSelect() { return <div data-testid=\"resource-slot-boundary\" />; }",
    "export function CandidateCreditsFields({ info, onChange, disabled }: any) { return <label className=\"field\">作者<input aria-label=\"验收作者字段\" disabled={disabled} value={info.provenance.author} onChange={(e) => onChange({ ...info, provenance: { ...info.provenance, author: e.target.value } })} /></label>; }",
  ].join("\n"),
  "mock-ipc.ts": "export const IPC = new Proxy({}, { get: (_target, key) => String(key) });",
  "main.tsx": [
    "import React, { useState } from 'react';",
    "import { createRoot } from 'react-dom/client';",
    "import { QueryClient, QueryClientProvider } from '@tanstack/react-query';",
    "import { ResourceFileActions } from '" + path.join(root, "src-ui/modules/ResourceFileActions.tsx").split(String.fromCharCode(92)).join("/") + "';",
    "import { PublicationDetails } from '" + path.join(root, "src-ui/shared/PublicationDetails.tsx").split(String.fromCharCode(92)).join("/") + "';",
    "import { runtime } from './runtime';",
    "import '" + path.join(root, "src-ui/style.css").split(String.fromCharCode(92)).join("/") + "';",
    "import '" + path.join(root, "src-ui/interface.css").split(String.fromCharCode(92)).join("/") + "';",
    "function initial() { return runtime.persistedInfo || runtime.initialInfo || { provenance: { author: '', authorUrls: [], artist: '', artistUrls: [], sourceUrl: '', version: '', publication: null, partId: '' }, note: '' }; }",
    "function App() { const [open, setOpen] = useState(false); const row: any = { key: 'cards/100', category: 'cards', entityId: '100', entityName: '验收候选', section: 'hand', canonical: 'UT_HandCard_100', files: [{ hash: 'fixture-candidate-hash', path: 'F:/fixture/candidate.png', sourceName: 'candidate.png', info: initial() }], disabled: false }; const file = row.files[0]; return <main style={{ padding: 24, minHeight: '100vh' }}><h1>Publication Editor 隔离验收</h1><button className=\"button\" id=\"open-editor\" onClick={() => setOpen(true)}>打开候选编辑器</button><section data-testid=\"standalone-publication\" style={{ marginTop: 24 }}><PublicationDetails info={{ title: '多图纯文本验收', description: '简介 <b>不是 HTML</b>', readme: '第一行 <img src=x onerror=\"window.__xss=1\">\\n<script>window.__xss=2</script>', parts: [{ id: 'part-root', title: '外观包', description: '子包纯文本', parentId: null }, { id: 'part-child', title: '夜间变体', description: '子包说明', parentId: 'part-root' }], images: [{ sha256: 'standalone-1', name: 'cover.png' }, { sha256: 'standalone-2', name: 'image-2.png' }, { sha256: 'standalone-3', name: 'image-3.png' }] }} /></section>{open && <ResourceFileActions row={row} file={file} onClose={() => { runtime.closeCount++; setOpen(false); }} />}</main>; }",
    "const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });",
    "createRoot(document.getElementById('root')!).render(<QueryClientProvider client={queryClient}><App /></QueryClientProvider>);",
  ].join("\n"),
};
await Promise.all(Object.entries(fixtureSources).map(([name, contents]) => fs.writeFile(path.join(fixture, name), contents, "utf8")));
report.fixtureFiles = Object.keys(fixtureSources).map((name) => path.join(fixture, name));
let vite, browser, context, page;
const sourceErrors = [];
async function screenshot(name) { if (page) await page.screenshot({ path: path.join(dirs.evidence, name + ".png"), fullPage: true, animations: "disabled" }).catch((e) => sourceErrors.push("screenshot " + name + ": " + e.message)); }
async function check(id, fn) { const started = Date.now(); try { const details = await fn(); const status = details && details.defect ? "defect" : "passed"; report.checks.push({ id, status, durationMs: Date.now() - started, details }); console.log((status === "defect" ? "DEFECT " : "PASS ") + id); } catch (error) { const entry = { id, status: "failed", durationMs: Date.now() - started, error: error?.stack || String(error) }; report.checks.push(entry); console.error("FAIL " + id + " " + (error?.message || error)); await screenshot(id + "-failed"); } }
async function markDefect(id, details, evidenceName) { report.checks.push({ id, status: "defect", details }); report.defects.push({ id, severity: "high", title: "图片异步添加期间父级 Modal 仍允许关闭，草稿可丢失", reproduction: details, evidence: path.join(dirs.evidence, evidenceName + ".png"), likelyOwner: "父层 ResourceFileActions / shared Modal 接线" }); console.error("DEFECT " + id); await screenshot(evidenceName); }
function noModal() { return page.getByRole("dialog").count().then((count) => count === 0); }
async function openEditor() { if (await noModal()) await page.getByRole("button", { name: "打开候选编辑器" }).click(); await page.getByRole("dialog").waitFor({ state: "visible" }); const editor = page.locator(".candidate-publication-editor > details").first(); if (await editor.count() && !(await editor.evaluate((el) => el.open))) await editor.locator("summary").click(); }
async function startDeferredPicker() { await page.evaluate(() => { window.__acceptance.pickerMode = "deferred"; }); await page.getByRole("button", { name: "添加作品图片" }).click(); await page.waitForFunction(() => !!window.__acceptance.pendingPick); }
async function resolvePicker(paths = []) { await page.evaluate((v) => window.__acceptance.pendingPick?.resolve(v), paths); }
async function startDeferredImageStorage() { await page.evaluate(() => { const s = window.__acceptance; s.pickerMode = "success"; s.addImageMode = "deferred"; }); await page.getByRole("button", { name: "添加作品图片" }).click(); await page.waitForFunction(() => !!window.__acceptance.pendingImage); }
async function resolveImage(image = { sha256: "close-lock-hash", name: "busy-cover.png" }) { await page.evaluate((v) => window.__acceptance.pendingImage?.resolve(v), image); }

try {
  if (!chrome) throw new Error("没有找到本机 Chrome/Edge；不下载或安装浏览器");
  const [{ createServer }, { default: react }, { default: tailwind }] = await Promise.all([import("vite"), import("@vitejs/plugin-react"), import("@tailwindcss/vite")]);
  const aliases = [
    ["../hooks/useApp", "mock-hooks.tsx"], ["../core/ipc/commands", "mock-ipc.ts"], ["../core/domain/resources", "mock-resources.ts"], ["../core/domain/candidateInfo", "mock-candidate-domain.ts"], ["../core/services/candidateInfo", "mock-candidate-info.ts"], ["../core/services/publication", "mock-publication.ts"], ["../core/services/app", "mock-app.ts"], ["../shared/CandidateComparison", "mock-children.tsx"], ["../shared/ResourceSlotSelect", "mock-children.tsx"], ["../shared/CandidateCreditsFields", "mock-children.tsx"],
  ].map(([find, file]) => ({ find, replacement: path.join(fixture, file) }));
  vite = await createServer({ configFile: false, root, cacheDir: dirs.cache, publicDir: false, plugins: [tailwind()], esbuild: { jsx: "automatic" }, resolve: { alias: aliases, dedupe: ["react", "react-dom", "@tanstack/react-query", "@radix-ui/react-dialog", "@radix-ui/react-select", "lucide-react"] }, optimizeDeps: { noDiscovery: true, include: ["react", "react-dom/client", "react/jsx-runtime", "react/jsx-dev-runtime", "@tanstack/react-query", "@radix-ui/react-dialog", "@radix-ui/react-select", "lucide-react"] }, server: { host: "127.0.0.1", port: 0, strictPort: false, fs: { allow: [root, fixture] }, hmr: { overlay: true } }, logLevel: "warn" });
  await vite.listen();
  const address = vite.httpServer.address();
  const baseURL = "http://127.0.0.1:" + address.port;
  report.url = baseURL;
  context = await chromium.launchPersistentContext(dirs.profile, { executablePath: chrome, headless: true, viewport: { width: 1440, height: 1000 }, reducedMotion: "reduce", args: ["--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage"] });
  await context.route("**/*", (route) => { const u = new URL(route.request().url()); if (u.hostname === "127.0.0.1" || u.protocol === "data:") return route.continue(); report.blockedExternalRequests.push(u.href); return route.abort(); });
  page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on("console", (message) => report.console.push({ type: message.type(), text: message.text() }));
  page.on("pageerror", (error) => report.pageErrors.push(error.stack || error.message));
  await page.goto(baseURL + "/@fs/" + fixture.split(String.fromCharCode(92)).join("/") + "/index.html", { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Publication Editor 隔离验收" }).waitFor();

  await check("01-shared-publication-details-multiple-images-plaintext", async () => {
    const details = page.getByTestId("standalone-publication").locator(".publication-details");
    await page.waitForFunction(() => document.querySelectorAll('[data-testid="standalone-publication"] .publication-images img').length === 3);
    assert.equal(await details.locator(".publication-images img").count(), 3);
    assert.deepEqual(await details.locator(".publication-images img").evaluateAll((els) => els.map((el) => el.alt)), ["发布封面", "发布附图 1", "发布附图 2"]);
    const text = await details.locator(".publication-text").allTextContents();
    assert.ok(text.some((value) => value.includes("<img src=x onerror=\"window.__xss=1\">")), JSON.stringify(text));
    assert.equal(await details.locator(".publication-text img, .publication-text script").count(), 0);
    assert.equal(await details.locator(".publication-tree li").count(), 2);
    assert.equal(await details.locator(".publication-tree > li > ul > li").count(), 1);
    assert.equal(await page.evaluate(() => window.__xss || 0), 0);
    await screenshot("01-publication-details");
    return { imageCount: 3, treeRootCount: 1, textNodesOnly: true, xssExecuted: false };
  });

  await check("02-save-publication-and-partid-failure-retains-draft", async () => {
    await page.evaluate(() => { const s = window.__acceptance; s.initialInfo = { provenance: { author: '', authorUrls: [], artist: '', artistUrls: [], sourceUrl: '', version: '', publication: null, partId: '' }, note: '' }; s.persistedInfo = null; s.saved = []; s.saveCalls = 0; s.saveMode = 'fail'; });
    await openEditor();
    await page.getByRole("button", { name: "添加作品说明、附图与子包" }).click();
    await page.getByText("编辑作品资料", { exact: true }).click();
    await page.getByLabel("作品标题").fill("验收发行包");
    const readme = "保留草稿 <script>window.__draftXss=1</script>";
    await page.getByLabel("详细说明 / README").fill(readme);
    await page.getByRole("button", { name: /添加子包/ }).click();
    const partTitle = page.locator(".publication-part-fields input").first();
    await partTitle.fill("纹理增强包");
    const partDescription = page.locator(".publication-part-fields textarea").first();
    await partDescription.fill("高分辨率纹理资源");
    await page.getByRole("combobox", { name: "当前 Mod 所属子包" }).click();
    await page.getByRole("option", { name: "纹理增强包", exact: true }).click();
    await page.getByRole("button", { name: "保存信息" }).click();
    await page.getByText("模拟保存失败", { exact: true }).waitFor();
    assert.equal(await page.getByLabel("作品标题").inputValue(), "验收发行包");
    assert.equal(await page.getByLabel("详细说明 / README").inputValue(), readme);
    assert.equal(await page.getByRole("combobox", { name: "当前 Mod 所属子包" }).innerText(), "纹理增强包");
    const firstAttempt = await page.evaluate(() => window.__acceptance.saved[0].draft);
    assert.equal(firstAttempt.provenance.publication.parts[0].title, "纹理增强包");
    assert.equal(firstAttempt.provenance.partId, firstAttempt.provenance.publication.parts[0].id);
    await page.evaluate(() => { window.__acceptance.saveMode = 'success'; });
    await page.getByRole("button", { name: "保存信息" }).click();
    await page.getByText("信息已保存", { exact: true }).waitFor();
    const saved = await page.evaluate(() => window.__acceptance.persistedInfo);
    assert.equal(saved.provenance.publication.title, "验收发行包");
    assert.equal(saved.provenance.publication.readme, readme);
    assert.equal(saved.provenance.publication.parts[0].description, "高分辨率纹理资源");
    assert.equal(saved.provenance.publication.parts[0].parentId, "");
    assert.equal(saved.provenance.partId, saved.provenance.publication.parts[0].id);
    await screenshot("02-publication-save-retry");
    return { failedSaveRetained: true, retriedSaveCapturedDraft: true, partId: saved.provenance.partId, publicationTitle: saved.provenance.publication.title, readmePlainText: true };
  });

  await check("03-image-picker-failure-retains-publication-draft", async () => {
    await page.evaluate(() => { window.__acceptance.pickerMode = 'fail'; });
    await page.getByRole("button", { name: "添加作品图片" }).click();
    await page.getByRole("alert").filter({ hasText: "模拟选择图片失败" }).waitFor();
    assert.equal(await page.getByLabel("作品标题").inputValue(), "验收发行包");
    assert.equal(await page.getByLabel("详细说明 / README").inputValue(), "保留草稿 <script>window.__draftXss=1</script>");
    assert.equal(await page.locator(".publication-image-order").count(), 0);
    await screenshot("03-image-picker-failure-draft");
    return { draftRetained: true, imageCount: 0, visibleError: true };
  });

  await check("04-image-storage-async-lock-and-success", async () => {
    await page.evaluate(() => { const s = window.__acceptance; s.pickerMode = 'success'; s.addImageMode = 'deferred'; });
    await page.getByRole("button", { name: "添加作品图片" }).click();
    await page.waitForFunction(() => !!window.__acceptance.pendingImage);
    assert.equal(await page.getByRole("button", { name: "保存信息" }).isDisabled(), true);
    assert.equal(await page.getByLabel("作品标题").isDisabled(), true);
    await screenshot("04-image-storage-pending");
    await page.evaluate(() => window.__acceptance.pendingImage.resolve({ sha256: 'stored-cover-hash', name: 'cover.png' }));
    await page.getByText("封面 · cover.png", { exact: true }).waitFor();
    assert.equal(await page.getByRole("button", { name: "保存信息" }).isDisabled(), false);
    await page.getByRole("button", { name: "保存信息" }).click();
    await page.getByText("信息已保存", { exact: true }).waitFor();
    const saved = await page.evaluate(() => window.__acceptance.persistedInfo);
    assert.equal(saved.provenance.publication.images.length, 1);
    assert.equal(saved.provenance.publication.images[0].sha256, "stored-cover-hash");
    assert.equal(saved.provenance.partId, saved.provenance.publication.parts[0].id);
    await screenshot("04-image-storage-saved");
    return { editAndSaveLockedDuringStorage: true, imageSaved: true, partIdPreserved: true };
  });

  const closeAttempts = [
    { id: "05-close-button-during-picker", evidence: "05-close-button", trigger: async () => page.getByRole("button", { name: "关闭" }).click() },
    { id: "06-escape-during-picker", evidence: "06-escape", trigger: async () => page.keyboard.press("Escape") },
    { id: "07-overlay-during-picker", evidence: "07-overlay", trigger: async () => page.locator(".modal-overlay").click({ position: { x: 6, y: 6 } }) },
  ];
  const storageCloseAttempts = [
    { id: "08-close-button-during-image-storage", evidence: "08-close-button-storage", trigger: closeAttempts[0].trigger },
    { id: "09-escape-during-image-storage", evidence: "09-escape-storage", trigger: closeAttempts[1].trigger },
    { id: "10-overlay-during-image-storage", evidence: "10-overlay-storage", trigger: closeAttempts[2].trigger },
  ];
  for (const test of closeAttempts) {
    await check(test.id, async () => {
      await openEditor();
      const partTitle = page.locator(".publication-part-fields input").first();
      await partTitle.fill("选择期间未保存标题");
      await startDeferredPicker();
      assert.equal(await page.getByRole("button", { name: "保存信息" }).isDisabled(), true);
      await screenshot(test.evidence + "-before");
      await test.trigger();
      await page.waitForTimeout(150);
      const closed = await noModal();
      await screenshot(test.evidence + "-after");
      await resolvePicker([]);
      if (!closed) {
        await partTitle.waitFor({ state: "visible" });
        assert.equal(await partTitle.inputValue(), "选择期间未保存标题", "阻止关闭后应保留正在编辑的子包草稿");
        await page.getByRole("button", { name: "关闭" }).click();
      } else {
        report.defects.push({ id: test.id, severity: "high", title: "图片选择异步期间 Modal 仍可关闭，编辑草稿丢失", reproduction: "打开候选编辑器并修改子包标题 → 添加作品图片并保持选择 promise 未完成 → " + test.id + " → Modal 被关闭，未保存子包草稿随 unmount 丢失。", evidence: path.join(dirs.evidence, test.evidence + "-after.png"), likelyOwner: "父层 ResourceFileActions / shared Modal 接线" });
      }
      return closed ? { modalClosedWhilePickerPending: true, defect: true, finding: "busy 未阻止关闭" } : { modalRemainedOpen: true, unsavedPartTitleRetained: true };
    });
  }
  for (const test of storageCloseAttempts) {
    await check(test.id, async () => {
      await openEditor();
      const partTitle = page.locator(".publication-part-fields input").first();
      await partTitle.fill("入库期间未保存标题");
      await startDeferredImageStorage();
      assert.equal(await page.getByRole("button", { name: "保存信息" }).isDisabled(), true);
      await screenshot(test.evidence + "-before");
      await test.trigger();
      await page.waitForTimeout(150);
      const closed = await noModal();
      await screenshot(test.evidence + "-after");
      await resolveImage();
      if (!closed) {
        await page.getByText("封面 · busy-cover.png", { exact: true }).waitFor();
        await partTitle.waitFor({ state: "visible" });
        assert.equal(await partTitle.inputValue(), "入库期间未保存标题", "入库完成后应保留未保存的子包草稿");
        await page.getByRole("button", { name: "关闭" }).click();
      } else {
        report.defects.push({ id: test.id, severity: "high", title: "图片入库异步期间 Modal 仍可关闭，编辑草稿丢失", reproduction: "打开候选编辑器并修改子包标题 → 选中文件并保持 publicationService.addImage promise 未完成 → " + test.id + " → Modal 被关闭，未保存子包草稿随 unmount 丢失。", evidence: path.join(dirs.evidence, test.evidence + "-after.png"), likelyOwner: "父层 ResourceFileActions / shared Modal 接线" });
      }
      return closed ? { modalClosedWhileImageStoragePending: true, defect: true, finding: "busy 未阻止关闭" } : { modalRemainedOpen: true, imageStored: true, unsavedPartTitleRetained: true };
    });
  }

  await check("11-browser-errors-and-source-isolation", async () => {
    assert.equal(report.pageErrors.length, 0, JSON.stringify(report.pageErrors));
    assert.equal(report.blockedExternalRequests.length, 0, JSON.stringify(report.blockedExternalRequests));
    assert.equal(sourceErrors.length, 0, JSON.stringify(sourceErrors));
    report.sourcesAfter = await fingerprints();
    report.sourceChangedDuringRun = Object.keys(report.sourcesBefore).filter((file) => report.sourcesBefore[file] !== report.sourcesAfter[file]);
    assert.deepEqual(report.sourceChangedDuringRun, [], "生产组件在验收过程中发生了改动");
    return { pageErrors: 0, externalRequests: 0, protectedProductionFilesChanged: [] };
  });
} catch (error) {
  report.infrastructure.error = error?.stack || String(error);
  if (page) await screenshot("infrastructure-failed");
} finally {
  if (context) await context.close().catch((e) => { report.infrastructure.browserCloseError = String(e); });
  if (vite) await vite.close().catch((e) => { report.infrastructure.viteCloseError = String(e); });
  report.sourcesAfter = await fingerprints().catch((e) => ({ error: String(e) }));
  report.sourceChangedDuringRun = Object.keys(report.sourcesBefore || {}).filter((file) => report.sourcesBefore[file] !== report.sourcesAfter[file]);
  report.finishedAt = new Date().toISOString();
  report.passed = !report.infrastructure.error && report.checks.length === 11 && report.checks.every((check) => check.status === "passed") && report.defects.length === 0 && report.sourceChangedDuringRun.length === 0;
  report.spaceAfter = await space();
  await fs.writeFile(path.join(output, "browser-console.json"), JSON.stringify({ console: report.console, pageErrors: report.pageErrors, blockedExternalRequests: report.blockedExternalRequests }, null, 2));
  await fs.writeFile(path.join(output, "report.json"), JSON.stringify(report, null, 2));
  const summary = ["# Publication Editor 浏览器隔离验收", "", "- 时间：" + report.finishedAt, "- 结果：" + (report.passed ? "通过" : report.defects.length ? "发现缺陷" : "未通过/基础设施问题"), "- 脚本：test/acceptance/verify-publication-editor-ui.mjs", "- 产物：" + output, "", "## 检查", ...report.checks.map((c) => "- " + c.id + " — " + c.status + (c.error ? " — " + c.error.split("\n")[0] : "")), "", "## 缺陷", ...(report.defects.length ? report.defects.map((d) => "- " + d.id + ": " + d.title + "；证据：" + d.evidence + "；复现：" + d.reproduction) : ["- 无"]), "", "## 限制", ...report.limitations.map((x) => "- " + x), ""].join("\n");
  await fs.writeFile(path.join(output, "handoff.md"), summary, "utf8");
  await fs.writeFile(path.join(outputRoot, "latest-run.txt"), output + "\n", "utf8");
  console.log(JSON.stringify({ output, passed: report.passed, checks: report.checks.map(({ id, status }) => ({ id, status })), defects: report.defects.length, sourceChangedDuringRun: report.sourceChangedDuringRun, spaceAfter: report.spaceAfter, infrastructure: report.infrastructure }, null, 2));
  if (!report.passed) process.exitCode = 1;
}
