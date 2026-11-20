import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { mkdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const work = process.env.APMM_WORK_DIR || "B:/APMM-next-work";
const output = path.join(work, "ui-preview-runtime-tests", new Date().toISOString().replaceAll(":", "-"));
const evidence = [];
let browser;

before(async () => {
  await mkdir(output, { recursive: true });
  process.env.TEMP = path.join(work, "temp");
  process.env.TMP = process.env.TEMP;
  const executablePath = process.env.APMM_BROWSER || [
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  ].find(existsSync);
  browser = await chromium.launch({ executablePath, headless: true });
});

after(async () => {
  await writeFile(path.join(output, "metrics.json"), JSON.stringify(evidence, null, 2));
  await browser?.close();
  console.log("Runtime lifecycle evidence: " + output);
});

async function fixture() {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } });
  await page.setContent('<div id="host" style="position:relative;width:500px;height:400px"></div>');
  await page.addStyleTag({ path: path.join(root, "plugins/ui-preview/viewer/viewer.css") });
  for (const file of ["scene-tint.js", "scene-text.js", "preview-drag-scroll.js", "preview-lists.js", "render.js"]) {
    await page.addScriptTag({ path: path.join(root, "plugins/ui-preview/viewer", file) });
  }
  await page.evaluate(() => {
    globalThis.fontRequests = [];
    globalThis.pendingFonts = [];
    globalThis.inspectCalls = 0;
    const NativeFontFace = globalThis.FontFace;
    globalThis.FontFace = class extends NativeFontFace {
      constructor(family, source) { super(family, source); globalThis.fontRequests.push(family); }
      load() { return new Promise((resolve, reject) => globalThis.pendingFonts.push({ face: this, resolve, reject })); }
    };
    globalThis.APMMPreviewVisibility = { inspect: () => { globalThis.inspectCalls++; return { visible: true }; } };
    globalThis.APMMSceneMasks = { apply: () => ({ dispose() {}, refresh() {} }) };
    globalThis.makeNode = (id, parent = null, extra = {}) => ({
      id, name: id, parent, children: [], rect: { x: 0, y: 0, width: 32, height: 32 }, ...extra,
    });
    globalThis.makeScene = (nodes, extra = {}) => ({
      schema: "apmm.ui-scene", schema_version: 1, canvas: { width: 400, height: 300 },
      root_ids: nodes.filter(node => node.parent === null).map(node => node.id), nodes, resources: {}, ...extra,
    });
  });
  return page;
}

test("only text drawn in this scene loads a font, and dispose releases indexes", async () => {
  const page = await fixture();
  try {
    const result = await page.evaluate(() => {
      const host = document.getElementById("host");
      const scene = makeScene([
        makeNode("visible", null, { text: { content: "文字", font_resource: "used" } }),
        makeNode("hidden", null, { visible: false, text: { content: "隐藏", font_resource: "hidden" } }),
      ], { fonts: {
        used: { family: "apmm-font-aaaa", path: "fonts/aaaa.ttf" },
        hidden: { family: "apmm-font-bbbb", path: "fonts/bbbb.ttf" },
        unused: { family: "apmm-font-cccc", path: "fonts/cccc.ttf" },
      } });
      const engine = APMMScene.create(host, scene);
      const active = { fonts: [...fontRequests], nodes: host.querySelectorAll(".ui-scene-node").length };
      engine.dispose();
      return { active, fontsAfter: document.fonts.size, nodesAfter: host.childElementCount, retainedNode: !!engine.getNode("visible") };
    });
    evidence.push({ name: "drawn-fonts", ...result });
    assert.deepEqual(result.active.fonts, ["apmm-font-aaaa"]);
    assert.equal(result.active.nodes, 1);
    assert.equal(result.fontsAfter, 0);
    assert.equal(result.nodesAfter, 0);
    assert.equal(result.retainedNode, false);
  } finally { await page.close(); }
});

test("removed virtual rows release tiled resources and ignore late image callbacks", async () => {
  const page = await fixture();
  try {
    const result = await page.evaluate(async () => {
      const scene = makeScene([makeNode("list", null, {
        rect: { x: 0, y: 0, width: 40, height: 40 },
        list: { layout: 0, column_gap: 0, line_gap: 0 },
        virtual: { rows: Array.from({ length: 40 }, (_, id) => ({ id })), blueprint: [makeNode("template")], root: "template" },
      })], { resources: { image: { path: "assets/aaaa.png", width: 32, height: 32, scale_by_tile: true } } });
      globalThis.APMMPreviewItems = { materialize: (_node, index) => [makeNode("row-" + index, null, { image: { resource: "image" } })] };
      let requests = 0;
      const host = document.getElementById("host");
      const engine = APMMScene.create(host, scene, { assetUrl: () => { requests++; return "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg'/>"; } });
      engine.setZoom(1);
      await new Promise(resolve => setTimeout(resolve, 80));
      const first = host.querySelector('[data-node-id="row-0"]');
      const image = first.querySelector("img");
      const surface = image.previousElementSibling;
      const initialImages = host.querySelectorAll("img").length;
      const list = host.querySelector('[data-node-id="list"]');
      list.scrollTop = 500;
      list.dispatchEvent(new Event("scroll"));
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const callsBefore = inspectCalls;
      image.dispatchEvent(new Event("load"));
      const result = {
        initialImages, activeImages: host.querySelectorAll("img").length, requests,
        removedImageSrc: image.getAttribute("src"), removedSurface: surface.style.backgroundImage,
        lateImageInspections: inspectCalls - callsBefore, retainedNode: !!engine.getNode("row-0"),
      };
      engine.dispose();
      return { ...result, afterImages: host.querySelectorAll("img").length, afterVisibility: engine.getVisibility().length };
    });
    evidence.push({ name: "virtual-row-release", ...result });
    assert.ok(result.initialImages <= 3);
    assert.ok(result.activeImages <= 3);
    assert.equal(result.removedImageSrc, null);
    assert.equal(result.removedSurface, "");
    assert.equal(result.lateImageInspections, 0);
    assert.equal(result.retainedNode, false);
    assert.equal(result.afterImages, 0);
    assert.equal(result.afterVisibility, 0);
  } finally { await page.close(); }
});

test("late font loads cannot re-register a disposed face across page switches", async () => {
  const page = await fixture();
  try {
    const result = await page.evaluate(async () => {
      const host = document.getElementById("host");
      const counts = [];
      for (let index = 0; index < 12; index++) {
        const scene = makeScene([makeNode("text", null, { text: { content: String(index), font_resource: "used" } })], {
          fonts: { used: { family: "apmm-font-aaaa", path: "fonts/aaaa.ttf" } },
        });
        const engine = APMMScene.create(host, scene);
        counts.push({ fonts: document.fonts.size, nodes: host.querySelectorAll(".ui-scene-node").length });
        engine.dispose();
      }
      for (const pending of pendingFonts) pending.resolve(pending.face);
      await Promise.resolve();
      await Promise.resolve();
      return { counts, requests: fontRequests.length, remainingFonts: document.fonts.size, remainingNodes: host.childElementCount };
    });
    evidence.push({ name: "late-font-lifecycle", ...result });
    assert.equal(result.requests, 12);
    assert.ok(result.counts.every(item => item.fonts === 1 && item.nodes === 1));
    assert.equal(result.remainingFonts, 0);
    assert.equal(result.remainingNodes, 0);
  } finally { await page.close(); }
});

test("canvas images load only near the viewport and release when scrolled away", async () => {
  const page = await fixture();
  try {
    const result = await page.evaluate(async () => {
      const host = document.getElementById("host"), requests = [];
      const scene = makeScene([
        makeNode("top", null, { image: { resource: "top" } }),
        makeNode("bottom", null, { rect: { x: 0, y: 1000, width: 32, height: 32 }, image: { resource: "bottom" } }),
      ], { canvas: { width: 400, height: 2000 }, resources: {
        top: { path: "assets/aaaa.png", width: 32, height: 32 },
        bottom: { path: "assets/bbbb.png", width: 32, height: 32 },
      } });
      const engine = APMMScene.create(host, scene, { assetUrl: logical => { requests.push(logical); return "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='32' height='32'/>"; } });
      engine.setZoom(1);
      await new Promise(resolve => setTimeout(resolve, 120));
      const first = { requests: [...requests], imagesWithSource: host.querySelectorAll("img[src]").length };
      const viewport = host.querySelector(".ui-scene-viewport");
      viewport.scrollTop = 900;
      await new Promise(resolve => setTimeout(resolve, 120));
      const scrolled = { requests: [...requests], imagesWithSource: host.querySelectorAll("img[src]").length, topSource: host.querySelector('[data-node-id="top"] img').getAttribute("src") };
      engine.dispose();
      return { first, scrolled, afterImages: host.querySelectorAll("img").length };
    });
    evidence.push({ name: "viewport-image-loading", ...result });
    assert.deepEqual(result.first.requests, ["assets/aaaa.png"]);
    assert.equal(result.first.imagesWithSource, 1);
    assert.deepEqual(result.scrolled.requests, ["assets/aaaa.png", "assets/bbbb.png"]);
    assert.equal(result.scrolled.imagesWithSource, 1);
    assert.equal(result.scrolled.topSource, null);
    assert.equal(result.afterImages, 0);
  } finally { await page.close(); }
});

test("switching a snapshot source keeps the canvas and browsing position", async () => {
  const page = await fixture();
  try {
    for (const file of ["mod-overlay.js", "mod-viewer.js"]) await page.addScriptTag({ path: path.join(root, "plugins/ui-preview/viewer", file) });
    const result = await page.evaluate(async () => {
      const host = document.getElementById("host"), requests = [];
      const scene = makeScene([makeNode("image", null, { image: { resource: "image" } })], {
        id: "shared-scene", resources: { image: { path: "assets/aaaa.png", width: 32, height: 32, application_slot: "slot" } },
      });
      const session = { schema: "apmm.mod-preview", schema_version: 1, id: "one", sourceSceneId: "shared-scene", scene, overrides: {}, observations: [], inventory: [], snapshot: { sourceKind: "official-local" }, assetUrl: logical => { requests.push(logical); return "data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='32' height='32'/>"; } };
      const instance = APMMModViewer.mount(host, session, { view: { zoom: .8, scrollLeft: 3, scrollTop: 4 } });
      await new Promise(resolve => setTimeout(resolve, 80));
      const canvas = host.querySelector(".ui-scene-canvas"), image = host.querySelector("img"), before = instance.getView();
      instance.update({ ...session, id: "two", overrides: { image: { path: "mods/bbbb.png", width: 16, height: 16, application_slot: "slot", hash: "a".repeat(64) } }, snapshot: { sourceKind: "temporary-candidate", candidate: { hash: "a".repeat(64), canonical: "slot" } } });
      await new Promise(resolve => setTimeout(resolve, 80));
      const result = { sameCanvas: canvas === host.querySelector(".ui-scene-canvas"), sameImage: image === host.querySelector("img"), before, after: instance.getView(), requests };
      instance.dispose();
      return result;
    });
    evidence.push({ name: "source-update-canvas", ...result });
    assert.equal(result.sameCanvas, true);
    assert.equal(result.sameImage, true);
    assert.equal(result.before.zoom, result.after.zoom);
    assert.equal(result.before.scrollLeft, result.after.scrollLeft);
    assert.equal(result.before.scrollTop, result.after.scrollTop);
    assert.ok(result.requests.includes("mods/bbbb.png"));
  } finally { await page.close(); }
});

test("navigation keeps one page session and ignores a page returned after disposal", async () => {
  const page = await fixture();
  try {
    await page.addScriptTag({ path: path.join(root, "plugins/ui-preview/viewer/preview-router.js") });
    const result = await page.evaluate(async () => {
      globalThis.APMMPreviewState = {
        normalize: (page, state) => ({ ...state, page }),
        routeKey: state => state.page,
        transition: (_state, action) => ({ page: action.page }),
        parent: () => ({ page: "Home" }),
      };
      const loads = [], renders = [], states = [];
      const makeSession = page => ({ id: page, scene: { preview_page: page, preview_catalog: {} } });
      const router = APMMPreviewRouter.create(makeSession("Home"), {
        capture: () => ({ zoom: 1 }), render: session => renders.push(session.id),
        loadPage: async page => { loads.push(page); return makeSession(page); },
        onState: state => states.push(state.page), onError: error => { throw Error(error); },
      });
      router.start();
      await router.action({ kind: "page", page: "Hero" });
      await router.action({ kind: "page", page: "Home" });
      await router.action({ kind: "page", page: "Hero" });
      router.dispose();
      let resolvePage;
      const lateRenders = [];
      const late = APMMPreviewRouter.create(makeSession("Home"), {
        capture: () => ({}), render: session => lateRenders.push(session.id),
        loadPage: () => new Promise(resolve => { resolvePage = resolve; }),
        onState: () => lateRenders.push("state"), onError: error => { throw Error(error); },
      });
      const pending = late.action({ kind: "page", page: "Fashion" });
      late.dispose();
      resolvePage(makeSession("Fashion"));
      await pending;
      return { loads, renders, states, lateRenders };
    });
    evidence.push({ name: "single-page-router", ...result });
    assert.deepEqual(result.loads, ["Hero", "Home", "Hero"]);
    assert.deepEqual(result.renders, ["Home", "Hero", "Home", "Hero"]);
    assert.deepEqual(result.lateRenders, []);
  } finally { await page.close(); }
});
