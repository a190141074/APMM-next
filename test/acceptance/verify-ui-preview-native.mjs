/** 在 B 盘发行副本及独立 Windows 桌面验证离线插件、资源边界和预览生命周期。 */
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { createInterface } from "node:readline";
import path from "node:path";
import { deflateSync } from "node:zlib";
import { chromium } from "playwright";

const sourceRoot = path.resolve(import.meta.dirname, "../..");
const version = readFileSync(path.join(sourceRoot, "VERSION"), "utf8").trim();
const build = JSON.parse(readFileSync(process.env.APMM_BUILD_REPORT, "utf8"));
const pluginZip = process.env.APMM_UI_PREVIEW_ZIP;
const pluginRoot = process.env.APMM_UI_PREVIEW_PAYLOAD;
const launcher = process.env.APMM_BACKGROUND_LAUNCHER;
const python = process.env.APMM_TEST_PYTHON;
const processMemoryScript =
  process.env.APMM_PROCESS_MEMORY_SCRIPT ||
  path.resolve(
    sourceRoot,
    "../APMM-plugin-ui-preview/tools/process-memory.ps1",
  );
assert.equal(build.version, version, "验收必须使用当前版本的发行构建");
assert.ok(
  pluginZip && pluginRoot && launcher && python,
  "请指定插件 ZIP、插件目录、独立桌面启动器和 Python",
);
const digest = (file) =>
  createHash("sha256").update(readFileSync(file)).digest("hex");
assert.ok(build.sourceInputs?.length, "构建报告必须记录程序输入摘要");
for (const input of build.sourceInputs)
  assert.equal(
    digest(path.join(sourceRoot, input.path)),
    input.sha256,
    input.path,
  );

const output = path.join(
  process.env.APMM_WORK_DIR || "B:/APMM-next-work",
  "ui-preview-native",
  randomUUID(),
);
assert.ok(
  path.resolve(output).toLowerCase().startsWith("b:\\apmm-next-work\\"),
  "原生验收只允许写入 B 盘专用工作区",
);
const appDir = path.join(output, "app");
cpSync(build.payload, appDir, { recursive: true });
for (const file of build.files)
  assert.equal(digest(path.join(appDir, file.path)), file.sha256, file.path);
const vault = path.join(appDir, "data/vault");
const modimg = path.join(output, "fixture-modimg");
mkdirSync(vault, { recursive: true });
mkdirSync(modimg, { recursive: true });
const libraryPath = path.join(appDir, "data/library.json");
writeFileSync(
  libraryPath,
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
const index = JSON.parse(
  readFileSync(path.join(pluginRoot, "preview-index.json"), "utf8"),
);
const targets = JSON.parse(
  readFileSync(path.join(pluginRoot, index.officialTargets.path), "utf8"),
);
const definitions = JSON.parse(
  readFileSync(path.join(sourceRoot, "config/manifest.json"), "utf8"),
);
const target = targets.targets.find(
  (row) =>
    row.page === "Hero" &&
    definitions.some((item) => item.canonical === row.slots?.[0]),
);
assert.ok(target, "插件必须含有正式资源库支持的角色预览目标");
const canonical = target.slots[0];
const definition = definitions.find((row) => row.canonical === canonical);
const sceneId = index.pages.find((row) => row.id === "Hero").sceneId;
const sceneMeta = index.scenes.find(
  (row) => row.kind === "official" && row.id === sceneId,
);
const scene = JSON.parse(
  readFileSync(path.join(pluginRoot, sceneMeta.path), "utf8"),
);
const resource = Object.values(scene.resources).find(
  (row) => row.application_slot === canonical && row.path,
);
assert.ok(resource, "角色夹具必须对应完整应用槽位");
/** 生成两张小型固定 RGBA PNG，只在隔离 Vault 中作为来源夹具。 */
function fixturePng(color) {
  function chunk(kind, data) {
    const type = Buffer.from(kind),
      bytes = Buffer.concat([type, data]);
    let crc = 0xffffffff;
    for (const byte of bytes) {
      crc ^= byte;
      for (let bit = 0; bit < 8; bit++)
        crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    const head = Buffer.alloc(4),
      tail = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    tail.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
    return Buffer.concat([head, bytes, tail]);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(64, 0);
  header.writeUInt32BE(64, 4);
  header[8] = 8;
  header[9] = 6;
  const rows = Buffer.alloc(64 * 257);
  for (let y = 0; y < 64; y++)
    for (let x = 0; x < 64; x++) rows.set(color, y * 257 + 1 + x * 4);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}
const candidatePath = path.join(vault, "acceptance-candidate.png");
const appliedPath = path.join(vault, "acceptance-applied.png");
writeFileSync(candidatePath, fixturePng([230, 20, 180, 255]));
writeFileSync(appliedPath, fixturePng([10, 190, 220, 255]));
const candidateHash = digest(candidatePath),
  appliedHash = digest(appliedPath);
assert.notEqual(candidateHash, appliedHash);
const appliedGamePath = path.join(modimg, canonical + ".png");
cpSync(appliedPath, appliedGamePath);
writeFileSync(
  libraryPath,
  JSON.stringify({
    version: 1,
    settings: {
      updateAutoCheck: false,
      previewDownloadPrompt: false,
      monitorDirectories: false,
      modimgPath: modimg,
    },
    heroes: {
      [definition.heroId]: {
        sections: {
          [definition.section]: {
            resources: {
              [canonical]: {
                activeHash: appliedHash,
                disabled: false,
                files: [
                  {
                    hash: candidateHash,
                    ext: ".png",
                    sourceName: "隔离验收候选",
                    relPath: path.basename(candidatePath),
                  },
                  {
                    hash: appliedHash,
                    ext: ".png",
                    sourceName: "隔离验收已应用",
                    relPath: path.basename(appliedPath),
                  },
                ],
              },
            },
          },
        },
      },
    },
    monsters: {},
  }),
);

const port = await new Promise((resolve) => {
  const server = createServer();
  server.listen(0, "127.0.0.1", () => {
    const value = server.address().port;
    server.close(() => resolve(value));
  });
});
const child = spawn(
  python,
  [
    "-X",
    "utf8",
    launcher,
    path.join(appDir, "astral-mod-manager.exe"),
    path.join(output, "heartbeat.jsonl"),
  ],
  {
    cwd: appDir,
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
    env: {
      ...process.env,
      APMM_WORK_DIR: "B:/APMM-next-work",
      TEMP: "B:/APMM-next-work/temp",
      TMP: "B:/APMM-next-work/temp",
      WEBVIEW2_USER_DATA_FOLDER: path.join(output, "webview"),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=" + port,
    },
  },
);
child.stderr.on("data", (bytes) => process.stderr.write(bytes));
const exited = new Promise((resolve) => child.once("exit", resolve));
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let browser,
  page,
  native,
  passed = false;
const checks = [],
  errors = [],
  measurements = [],
  sources = [];
const processMemory = (label) => {
  if (!existsSync(processMemoryScript)) return;
  const memory = JSON.parse(
    execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-File",
        processMemoryScript,
        "-RootProcessId",
        String(native.pid),
      ],
      { encoding: "utf8", windowsHide: true },
    ),
  );
  measurements.push({ label, ...memory });
};
try {
  native = await new Promise((resolve, reject) => {
    const lines = createInterface({ input: child.stdout });
    lines.once("line", (line) => {
      lines.close();
      try {
        resolve(JSON.parse(line));
      } catch (error) {
        reject(error);
      }
    });
    child.once("error", reject);
    child.once("exit", (code) => reject(Error("独立桌面启动器退出：" + code)));
  });
  for (let attempt = 0; attempt < 120; attempt++) {
    try {
      browser = await chromium.connectOverCDP("http://127.0.0.1:" + port);
      break;
    } catch {
      await delay(250);
    }
  }
  assert.ok(browser, "WebView2 调试端口没有就绪");
  for (let attempt = 0; attempt < 120; attempt++) {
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
    if (page) break;
    await delay(250);
  }
  assert.ok(page, "发行副本没有出现已注入 IPC 的应用页");
  page.on("pageerror", (error) => errors.push(error.message));
  // 在新建画布中记录实际 mount/update 的场景身份，避免切页等待误读上一页。
  await page.addInitScript(() => {
    let viewer;
    Object.defineProperty(globalThis, "APMMModViewer", {
      configurable: true,
      get: () => viewer,
      set(value) {
        const mount = value.mount;
        value.mount = function (host, session, options) {
          const record = (next) => {
            globalThis.__acceptanceScene = {
              page: next.scene.preview_page,
              sourceKind: next.snapshot?.sourceKind,
              overrides: next.overrides,
            };
          };
          const instance = mount.call(this, host, session, options);
          record(session);
          const update = instance.update;
          instance.update = function (next) {
            const result = update.call(this, next);
            record(next);
            return result;
          };
          return instance;
        };
        viewer = value;
      },
    });
  });
  const call = (command, args = {}) =>
    page.evaluate(
      ({ command, args }) => window.__TAURI_INTERNALS__.invoke(command, args),
      { command, args },
    );
  const choose = async (label, value, caption) => {
    const control = page.getByRole("combobox", { name: label, exact: true });
    if (await control.evaluate((node) => node.tagName === "SELECT"))
      await control.selectOption(value);
    else {
      await control.click();
      await page.getByRole("option", { name: caption, exact: true }).click();
    }
  };
  const waitTask = async (id, kind, started = performance.now()) => {
    for (let attempt = 0; attempt < 2400; attempt++) {
      const row = (await call("tasks_list")).find((value) => value.id === id);
      if (row && !["queued", "running"].includes(row.status)) {
        assert.equal(row.status, "completed", JSON.stringify(row));
        measurements.push({
          label: kind,
          taskMs: Math.round(performance.now() - started),
        });
        return row.result;
      }
      await delay(100);
    }
    throw Error("后台任务超时：" + kind);
  };
  const task = async (kind, args) => {
    const started = performance.now();
    const id = await call("task_execute", {
      kind,
      title: "UI 预览隔离验收：" + kind,
      args,
    });
    return waitTask(id, kind, started);
  };
  assert.equal(
    path.resolve(await call("get_data_dir")),
    path.resolve(appDir, "data"),
  );
  await page.locator('.nav-item[title="插件市场"]').waitFor();
  const welcome = page.getByRole("button", {
    name: "先进入工作区",
    exact: true,
  });
  if (await welcome.isVisible()) await welcome.click();
  await page.locator('.nav-item[title="设置"]').click();
  const settingsTabs = page.getByRole("tablist", {
    name: "设置分类",
    exact: true,
  });
  await settingsTabs.waitFor();
  await page.mouse.move(0, 0);
  const tabStates = await settingsTabs
    .getByRole("tab")
    .evaluateAll((tabs) =>
      tabs.map((tab) => ({
        selected: tab.getAttribute("aria-selected") === "true",
        background: getComputedStyle(tab).backgroundColor,
      })),
    );
  assert.equal(
    new Set(
      tabStates.filter((tab) => !tab.selected).map((tab) => tab.background),
    ).size,
    1,
  );
  measurements.push({ label: "settings-shared-tabs", tabStates });
  await page.screenshot({ path: path.join(output, "settings-tabs.png") });
  await page.locator('.nav-item[title="插件市场"]').click();
  const previewNav = page.locator('.nav-item[title="游戏 UI 预览"]');
  await previewNav.waitFor({ state: "detached" });
  await page.getByRole("heading", { name: "插件市场", exact: true }).waitFor();
  assert.equal(await page.locator("iframe.ui-preview-frame").count(), 0);
  assert.equal((await call("ui_preview_status")).installed, false);
  checks.push("插件未安装时没有创建侧栏入口、iframe 或加载场景资源");
  processMemory("plugin-absent-processes");
  const before = [libraryPath, candidatePath, appliedPath, appliedGamePath].map(
    digest,
  );
  await page
    .getByRole("heading", { name: "APMM 资产工具", exact: true })
    .waitFor();
  const previewCard = page
    .locator(".plugin-market-card")
    .filter({
      has: page.getByRole("heading", { name: "游戏 UI 预览", exact: true }),
    });
  assert.equal(
    await page
      .locator(".plugin-market-page")
      .getByText("提取范围", { exact: true })
      .count(),
    0,
  );
  assert.equal(
    await page
      .locator(".plugin-market-page")
      .getByText("工具操作与管理", { exact: true })
      .count(),
    0,
  );
  await previewCard
    .getByRole("button", { name: "安装本地 ZIP", exact: true })
    .waitFor();
  assert.equal(await page.locator("iframe.ui-preview-frame").count(), 0);
  await page.getByRole("tab", { name: "资源处理", exact: true }).click();
  assert.equal(await page.locator(".plugin-market-card").count(), 1);
  await page
    .getByRole("heading", { name: "APMM 资产工具", exact: true })
    .waitFor();
  await page.getByRole("tab", { name: "界面预览", exact: true }).click();
  await previewCard.waitFor();
  assert.equal(await page.locator(".plugin-market-card").count(), 1);
  await page.getByRole("tab", { name: /^全部插件/ }).click();
  assert.equal(await page.locator(".plugin-market-card").count(), 2);
  await page.screenshot({ path: path.join(output, "plugin-market.png") });
  // 仅替代系统选择器的返回值；市场回调、真实 IPC、任务队列和签名安装均照常执行。
  await page.evaluate((zip) => {
    const originalFetch = window.fetch;
    const dialogUrl = window.__TAURI_INTERNALS__.convertFileSrc(
      "plugin:dialog|open",
      "ipc",
    );
    window.__acceptanceDialogCalls = 0;
    window.__acceptanceRestoreDialog = () => {
      window.fetch = originalFetch;
    };
    // 当前 Tauri 的 invoke 是只读属性，因此在传输边界只拦截这一项选择器响应。
    window.fetch = (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url !== dialogUrl) return originalFetch.call(window, input, init);
      window.__acceptanceDialogCalls++;
      return Promise.resolve(
        new Response(JSON.stringify([zip]), {
          headers: {
            "Content-Type": "application/json",
            "Tauri-Response": "ok",
          },
        }),
      );
    };
  }, pluginZip);
  const installStarted = performance.now();
  await previewCard
    .getByRole("button", { name: "安装本地 ZIP", exact: true })
    .click();
  let installTask;
  for (let attempt = 0; attempt < 100; attempt++) {
    installTask = (await call("tasks_list")).find(
      (row) => row.kind === "ui-preview-install",
    );
    if (installTask) break;
    await delay(50);
  }
  assert.equal(
    await page.evaluate(() => window.__acceptanceDialogCalls),
    1,
    "未捕获到本轮系统文件选择器请求",
  );
  await page.evaluate(() => window.__acceptanceRestoreDialog());
  assert.ok(installTask, "市场安装操作没有创建原生后台任务");
  await page.locator('.nav-item[title="总览"]').click();
  await page.locator(".plugin-market-page").waitFor({ state: "detached" });
  await waitTask(installTask.id, "market-ui-preview-install", installStarted);
  const installed = await call("ui_preview_status");
  assert.equal(installed.valid, true);
  assert.equal(installed.installed, true);
  assert.equal(installed.pages, 5);
  await previewNav.waitFor();
  await page.locator('.nav-item[title="插件市场"]').click();
  await page.getByRole("heading", { name: "插件市场", exact: true }).waitFor();
  assert.equal(
    await previewCard
      .getByRole("button", { name: "打开预览", exact: true })
      .count(),
    0,
  );
  await previewNav.click();
  await page.locator("iframe.ui-preview-frame").waitFor();
  checks.push(
    "市场只展示与管理插件，离开市场后安装任务继续，安装完成后出现游戏 UI 预览侧栏入口",
  );
  const getFrame = async (wanted) => {
    await page.waitForFunction(
      () => !!document.querySelector("iframe.ui-preview-frame"),
    );
    for (let attempt = 0; attempt < 200; attempt++) {
      const frame = page
        .frames()
        .find(
          (value) =>
            value.url().includes("apmm-preview") &&
            value.url().includes("/viewer/index.html"),
        );
      if (
        frame &&
        (await frame.locator(".ui-scene-canvas").count()) &&
        (!wanted ||
          (await frame.evaluate(
            (name) => globalThis.__acceptanceScene?.page === name,
            wanted,
          )))
      )
        return frame;
      await delay(100);
    }
    throw Error("插件 iframe 画布未就绪：" + (wanted || "当前页"));
  };
  const measure = async (label) => {
    const frame = await getFrame();
    const value = await frame.evaluate(() => ({
      images: document.querySelectorAll("img[src]").length,
      nodes: document.querySelectorAll(".ui-scene-node").length,
      fonts: document.fonts.size,
      heapBytes: performance.memory?.usedJSHeapSize ?? null,
    }));
    measurements.push({ label, ...value });
  };
  for (const wanted of [
    "Home",
    "Hero",
    "Fashion",
    "NewGameLibrary",
    "AccountInfo",
  ]) {
    await choose(
      "游戏页面",
      wanted,
      {
        Home: "主菜单",
        Hero: "角色",
        Fashion: "装扮",
        NewGameLibrary: "图鉴",
        AccountInfo: "名片",
      }[wanted],
    );
    const frame = await getFrame(wanted);
    await frame.waitForFunction(() => {
      const images = [
        ...document.querySelectorAll(".ui-scene-canvas img[src]"),
      ];
      return (
        images.length > 0 &&
        images.every((image) => image.complete && image.naturalWidth > 0)
      );
    });
    await measure("player-" + wanted);
  }
  const frame = await getFrame();
  const isolation = await frame.evaluate(async () => {
    let parentBlocked = false;
    try {
      void parent.document.body;
    } catch {
      parentBlocked = true;
    }
    const nativeIpcObject = !!window.__TAURI_INTERNALS__;
    let nativeCommand = "unavailable";
    if (nativeIpcObject)
      nativeCommand = await Promise.race([
        window.__TAURI_INTERNALS__.invoke("get_data_dir").then(
          (value) => ({ allowed: true, value }),
          (error) => ({ allowed: false, error: String(error) }),
        ),
        new Promise((resolve) =>
          setTimeout(() => resolve({ allowed: false, timeout: true }), 3000),
        ),
      ]);
    return { nativeIpcObject, parentBlocked, nativeCommand };
  });
  measurements.push({ label: "iframe-isolation", ...isolation });
  assert.equal(isolation.parentBlocked, true);
  assert.equal(
    isolation.nativeIpcObject,
    false,
    "Tauri 主页面初始化被错误注入到预览框架",
  );
  assert.notEqual(
    isolation.nativeCommand?.allowed,
    true,
    "预览子页面可以调用原生应用命令",
  );
  checks.push(
    "离线安装后五页布局图片可解码，隔离 iframe 无原生 IPC 且不能读取宿主 DOM",
  );
  const catalog = await call("mod_preview_catalog");
  assert.ok(
    catalog.modCandidates.some(
      (row) => row.canonical === canonical && row.hash === candidateHash,
    ),
  );
  for (const source of [
    { kind: "original" },
    { kind: "candidate", canonical, hash: candidateHash },
    { kind: "applied" },
  ]) {
    const prepared = await task("mod-preview", {
      sceneId,
      source,
      viewState: target.viewState,
      needsExport: false,
    });
    const loaded = await call("mod_preview_read", {
      sessionId: prepared.sessionId,
    });
    const overrides = Object.values(loaded.session.overrides);
    assert.equal(
      loaded.session.snapshot.sourceKind,
      {
        original: "official-local",
        candidate: "temporary-candidate",
        applied: "actual-enabled-files",
      }[source.kind],
    );
    if (source.kind === "original") assert.equal(overrides.length, 0);
    else {
      assert.ok(overrides.length);
      assert.ok(
        overrides.every(
          (row) =>
            row.application_slot === canonical &&
            row.hash ===
              (source.kind === "candidate" ? candidateHash : appliedHash),
        ),
      );
    }
    sources.push({
      kind: source.kind,
      id: prepared.sessionId,
      overrides: overrides.map(({ application_slot, hash, sha256 }) => ({
        application_slot,
        hash,
        sha256,
      })),
    });
  }
  assert.deepEqual(
    [libraryPath, candidatePath, appliedPath, appliedGamePath].map(digest),
    before,
  );
  checks.push(
    "原版、临时候选、已应用快照保留完整槽位和来源，未修改库或 Mod 文件",
  );
  await choose("游戏页面", "Hero", "角色");
  await getFrame("Hero");
  await choose("预览内容", "mod", "Mod 效果");
  const sourceSelect = page.getByRole("combobox", {
    name: "效果来源",
    exact: true,
  });
  await sourceSelect.waitFor();
  for (const [value, kind, hash] of [
    [canonical + ":" + candidateHash, "temporary-candidate", candidateHash],
    ["applied", "actual-enabled-files", appliedHash],
    ["original", "official-local", null],
  ]) {
    await choose(
      "效果来源",
      value,
      value === "applied"
        ? "实际已应用目录"
        : value === "original"
          ? "随包官方原版"
          : "候选 · 隔离验收候选 · " + candidateHash.slice(0, 8),
    );
    const live = await getFrame("Hero");
    await live.waitForFunction(
      (wanted) => globalThis.__acceptanceScene?.sourceKind === wanted,
      kind,
    );
    const current = await live.evaluate(() => globalThis.__acceptanceScene);
    const rows = Object.values(current.overrides);
    if (!hash) assert.equal(rows.length, 0);
    else {
      assert.ok(rows.length);
      assert.ok(
        rows.every(
          (row) => row.application_slot === canonical && row.hash === hash,
        ),
      );
      await live.waitForFunction(() =>
        [...document.querySelectorAll(".ui-scene-canvas img[src]")].some(
          (image) =>
            image.src.includes("/mod-session/") &&
            image.complete &&
            image.naturalWidth > 0 &&
            image.getBoundingClientRect().width > 0,
        ),
      );
      const installBase = installed.entrypoint.replace(
        /viewer\/index\.html$/,
        "",
      );
      const session = sources.find(
        (row) =>
          row.kind === (hash === candidateHash ? "candidate" : "applied"),
      );
      const asset = await live.evaluate(
        async (url) => {
          const response = await fetch(url);
          const image = await createImageBitmap(await response.blob());
          const size = [image.width, image.height];
          image.close();
          return { status: response.status, size };
        },
        installBase +
          "mod-session/" +
          session.id +
          "/" +
          session.overrides[0].sha256,
      );
      assert.equal(asset.status, 200);
      assert.ok(asset.size.every((size) => size > 0));
    }
  }
  assert.deepEqual(
    [libraryPath, candidatePath, appliedPath, appliedGamePath].map(digest),
    before,
  );
  checks.push("真实 UI 可切换候选、已应用和原版，派生覆盖图可通过受限协议解码");
  const protectedFrame = await getFrame("Hero");
  const staticRow = Object.values(index.resources.official[sceneId]).find(
    (row) => row.mime === "image/webp" || row.mime === "image/png",
  );
  const installedId = new URL(installed.entrypoint).pathname.split("/")[1];
  const installedObject = path.join(
    appDir,
    "data/auxiliary/ui-preview/versions",
    installedId,
    staticRow.path,
  );
  const originalObject = readFileSync(installedObject);
  const corruptedObject = Buffer.from(originalObject);
  corruptedObject[0] ^= 1;
  const denied = async (url) => {
    const status = await protectedFrame.evaluate(async (value) => {
      try {
        return (await fetch(value, { cache: "no-store" })).status;
      } catch {
        return 0;
      }
    }, url);
    assert.notEqual(status, 200, "非法预览资源请求未被拒绝：" + url);
  };
  try {
    writeFileSync(installedObject, corruptedObject);
    await denied(
      new URL("../" + staticRow.path + "?tamper=1", installed.entrypoint).href,
    );
  } finally {
    writeFileSync(installedObject, originalObject);
  }
  const captured = sources.find((row) => row.kind === "candidate");
  await denied(new URL("../../plugin-private.key", installed.entrypoint).href);
  await denied(
    new URL(
      "../../mod-session" + captured.id + "/" + "0".repeat(64),
      installed.entrypoint,
    ).href,
  );
  await denied(
    installed.entrypoint
      .replace(installedId, "0".repeat(32))
      .replace(
        "viewer/index.html",
        "mod-session/" + captured.id + "/" + captured.overrides[0].sha256,
      ),
  );
  checks.push("篡改静态对象、未声明路径、错误派生摘要及安装版本均被协议拒绝");
  processMemory("preview-open-processes");
  for (let repeat = 0; repeat < 3; repeat++) {
    await page.locator('.nav-item[title="总览"]').click();
    await page
      .locator("iframe.ui-preview-frame")
      .waitFor({ state: "detached" });
    await previewNav.click();
    await getFrame();
    await measure("reopen-" + repeat);
  }
  const screenshotFrame = await getFrame();
  await screenshotFrame.waitForFunction(() => {
    const images = [...document.querySelectorAll(".ui-scene-canvas img[src]")];
    return (
      images.length > 0 &&
      images.every((image) => image.complete && image.naturalWidth > 0)
    );
  });
  await page.screenshot({ path: path.join(output, "preview.png") });
  await page.locator('.nav-item[title="总览"]').click();
  await page.locator("iframe.ui-preview-frame").waitFor({ state: "detached" });
  await delay(1500);
  processMemory("preview-closed-processes");
  await page.locator('.nav-item[title="插件市场"]').click();
  await previewCard
    .getByRole("button", { name: "卸载插件", exact: true })
    .click();
  await page.getByRole("button", { name: "确认卸载", exact: true }).click();
  await previewCard
    .getByRole("button", { name: "安装本地 ZIP", exact: true })
    .waitFor();
  await previewNav.waitFor({ state: "detached" });
  await page.getByRole("heading", { name: "插件市场", exact: true }).waitFor();
  assert.equal(await page.locator("iframe.ui-preview-frame").count(), 0);
  assert.equal((await call("ui_preview_status")).installed, false);
  assert.deepEqual(
    [libraryPath, candidatePath, appliedPath, appliedGamePath].map(digest),
    before,
  );
  checks.push(
    "离开预览页面销毁 iframe，卸载后侧栏入口消失并保留市场入口、资源库和 Mod 文件",
  );
  assert.deepEqual(errors, []);
  passed = true;
} catch (error) {
  errors.push(error.stack || String(error));
  throw error;
} finally {
  if (page && !page.isClosed())
    await page
      .screenshot({ path: path.join(output, "last-state.png") })
      .catch(() => {});
  writeFileSync(
    path.join(output, "report.json"),
    JSON.stringify(
      {
        passed,
        version,
        output,
        native,
        pluginZip,
        pluginSha256: digest(pluginZip),
        checks,
        measurements,
        sources,
        errors,
      },
      null,
      2,
    ),
  );
  await browser?.close().catch(() => {});
  if (child.exitCode === null) child.stdin.end("stop\n");
  await exited;
}
console.log(
  JSON.stringify(
    { passed, output, checks, measurements, sources, errors },
    null,
    2,
  ),
);
