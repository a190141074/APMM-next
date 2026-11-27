// 指标回归只验证统计口径、固定 PNG 与隔离边界，不代替发行 WebView 实测。
// 修改记录：2026-11-27，使用真实流分片和受控时钟验证首行取样边界。
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import { chromium } from "playwright";
import {
  installProbe,
  requestMetricsWindowClose,
} from "../acceptance/reference-metrics-webview.mjs";
import * as metrics from "../acceptance/reference-metrics-helpers.mjs";
import {
  summarize,
  summarizeMemory,
  jsonBytes,
  makePng,
  measureStorage,
  prepareFixture,
  sha256,
  assertWorkPath,
  validateBuild,
} from "../acceptance/reference-metrics-helpers.mjs";

test(
  "关闭测量先拒绝可选预览下载，再点击标题栏，不能把弹窗关闭当窗口关闭",
  { skip: !process.env.APMM_TEST_BROWSER },
  async () => {
    const base = assertWorkPath(
      path.join(process.env.APMM_WORK_DIR, "metrics-browser-tests"),
    );
    mkdirSync(base, { recursive: true });
    const root = mkdtempSync(path.join(base, "close-"));
    const context = await chromium.launchPersistentContext(
      path.join(root, "profile"),
      { executablePath: process.env.APMM_TEST_BROWSER, headless: true },
    );
    try {
      const page = context.pages()[0];
      await page.setContent(`
      <div id=workspace aria-hidden=true><button class="window-button close" aria-label="关闭" onclick="window.observed.windowClose++">X</button></div>
      <div role=dialog aria-modal=true aria-labelledby=title id=prompt><h2 id=title>尚未下载预览图</h2>
        <button aria-label="关闭" onclick="window.observed.promptClose++;dismiss()">X</button>
        <button onclick="window.observed.downloads++;dismiss()">是</button>
        <button onclick="window.observed.declines++;dismiss()">否</button>
      </div>
      <script>window.observed={windowClose:0,promptClose:0,downloads:0,declines:0};function dismiss(){document.getElementById('prompt').remove();document.getElementById('workspace').removeAttribute('aria-hidden');}</script>
    `);
      await requestMetricsWindowClose(page);
      assert.deepEqual(await page.evaluate(() => window.observed), {
        windowClose: 1,
        promptClose: 0,
        downloads: 0,
        declines: 1,
      });
      await page.setContent(
        `<button aria-label="关闭" onclick="window.wrong=true">其他关闭</button><button class="window-button close" aria-label="关闭" onclick="window.correct=true">窗口关闭</button>`,
      );
      await requestMetricsWindowClose(page);
      assert.equal(await page.evaluate(() => window.correct), true);
      assert.equal(await page.evaluate(() => window.wrong), undefined);
    } finally {
      await context.close();
    }
  },
);

test("启动器首行耗时在完整行收到时冻结，不包含后续 WebView 工作", async () => {
  const launcher = new EventEmitter();
  launcher.stdout = new PassThrough();
  let now = 1000;
  let samples = 0;
  const pending = metrics.waitForLauncherLine(launcher, 900, () => {
    samples++;
    return now;
  });
  launcher.stdout.write('{"pid":7,');
  assert.equal(samples, 0);
  now = 1050;
  launcher.stdout.write('"desktop":"isolated"}\n');
  now = 9000;
  const observed = await pending;
  assert.deepEqual(observed.native, { pid: 7, desktop: "isolated" });
  assert.equal(observed.launchToLauncherLineMs, 150);
  assert.equal(samples, 1);
});

test("启动器首行损坏或在首行前退出时拒绝采样", async () => {
  const malformed = new EventEmitter();
  malformed.stdout = new PassThrough();
  const invalid = metrics.waitForLauncherLine(malformed, 0);
  malformed.stdout.write("not-json\n");
  await assert.rejects(invalid, SyntaxError);
  const exited = new EventEmitter();
  exited.stdout = new PassThrough();
  const missing = metrics.waitForLauncherLine(exited, 0);
  exited.emit("exit", 3);
  await assert.rejects(missing, /独立桌面启动失败：3/);
  const failed = new EventEmitter();
  failed.stdout = new PassThrough();
  const error = metrics.waitForLauncherLine(failed, 0);
  failed.emit("error", new Error("启动被拒绝"));
  await assert.rejects(error, /启动被拒绝/);
});

test("分位数采用最近秩且不会改变原始样本", () => {
  const input = [100, 1, 20, 5];
  assert.deepEqual(summarize(input), {
    count: 4,
    min: 1,
    p50: 5,
    p95: 100,
    max: 100,
  });
  assert.deepEqual(input, [100, 1, 20, 5]);
  assert.deepEqual(summarize([]), {
    count: 0,
    min: null,
    p50: null,
    p95: null,
    max: null,
  });
  assert.throws(() => summarize([NaN]), /有限/);
});

test("真实 IPC 字节按 UTF-8 JSON 而非 JavaScript 字符数计量", () => {
  assert.equal(jsonBytes({ 文: "中" }), 13);
  assert.equal(jsonBytes(null), 4);
});

test(
  "只读 Tauri invoke 经 custom protocol fetch 统计真实命令和 UTF-8 请求体",
  { skip: !process.env.APMM_TEST_BROWSER },
  async () => {
    const base = assertWorkPath(
      path.join(process.env.APMM_WORK_DIR, "metrics-browser-tests"),
    );
    mkdirSync(base, { recursive: true });
    const root = mkdtempSync(path.join(base, "ipc-fetch-"));
    const context = await chromium.launchPersistentContext(
      path.join(root, "profile"),
      { executablePath: process.env.APMM_TEST_BROWSER, headless: true },
    );
    try {
      const page = context.pages()[0];
      await page.setContent("<!doctype html><html><body></body></html>");
      await page.evaluate(() => {
        window.fetch = async (input, init) => {
          window.__fetchRequests.push({ url: String(input), body: init?.body });
          return new Response("ok");
        };
        window.__fetchRequests = [];
        Object.defineProperty(window, "__TAURI_INTERNALS__", { value: {} });
        Object.defineProperty(window.__TAURI_INTERNALS__, "invoke", {
          value: (command, args) =>
            window.fetch("http://ipc.localhost/" + command, {
              method: "POST",
              body: JSON.stringify({ command, args }),
            }),
        });
      });
      await installProbe(page);
      const command = "workspace_snapshot";
      const args = { query: "角色" };
      await page.evaluate(
        async ({ command, args }) => {
          await window.__TAURI_INTERNALS__.invoke(command, args);
          await window.fetch("http://vault.localhost/image.png", {
            method: "POST",
            body: "not-ipc",
          });
        },
        { command, args },
      );
      const observed = await page.evaluate(() => ({
        stats: window.__referenceMetricsProbe.stats,
        fetches: window.__fetchRequests,
      }));
      assert.equal(observed.fetches.length, 2);
      assert.equal(observed.stats.calls, 1);
      assert.equal(observed.stats.bytes, jsonBytes({ command, args }));
      assert.deepEqual(observed.stats.commands, {
        [command]: jsonBytes({ command, args }),
      });
      await page.evaluate(() =>
        clearInterval(window.__referenceMetricsProbe.timer),
      );
    } finally {
      await context.close();
    }
  },
);

test("root 历史峰值不能与不同时刻的子进程峰值相加", () => {
  const samples = [
    {
      epochMs: 1,
      sampleWindowMs: 2,
      root: { peakWorkingSetBytes: 100 },
      processes: [
        { workingSetBytes: 30, privateBytes: 20 },
        { workingSetBytes: 60, privateBytes: 50 },
      ],
    },
    {
      epochMs: 2,
      sampleWindowMs: 3,
      root: { peakWorkingSetBytes: 110 },
      processes: [
        { workingSetBytes: 90, privateBytes: 80 },
        { workingSetBytes: 20, privateBytes: 10 },
      ],
    },
  ];
  assert.deepEqual(summarizeMemory(samples), {
    samples: 2,
    rootHistoricalPeakWorkingSetBytes: 110,
    sampledTreePeakWorkingSetBytes: 110,
    sampledTreePeakPrivateBytes: 90,
    peakWorkingSetEpochMs: 2,
    peakWorkingSetSampleWindowMs: 3,
    maxSampleWindowMs: 3,
    maxSampledProcessCount: 2,
    maxDiscoveredProcessCount: 2,
    maxUnreadableProcessCount: 0,
  });
});

test("固定 PNG 保持尺寸与确定性且各候选内容不同", () => {
  const a = makePng(2, 3, 1),
    b = makePng(2, 3, 2);
  assert.deepEqual([...a.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
  assert.equal(a.readUInt32BE(16), 2);
  assert.equal(a.readUInt32BE(20), 3);
  assert.deepEqual(a, makePng(2, 3, 1));
  assert.notDeepEqual(a, b);
  assert.throws(() => makePng(0, 3, 1), /尺寸/);
});

test("夹具只写 B 盘新目录并去重 canonical 资源身份", () => {
  const base =
    "B:/APMM-next-work/reference-lessons-20261126/metrics/helper-tests";
  mkdirSync(base, { recursive: true });
  const root = mkdtempSync(path.join(base, "fixture-"));
  const fixture = prepareFixture(
    root,
    [{ canonical: "a" }, { canonical: "a" }, { canonical: "b" }],
    { count: 2, width: 2, height: 3 },
  );
  assert.equal(fixture.images.length, 2);
  assert.equal(
    fixture.totalPngBytes,
    fixture.images.reduce((n, row) => n + row.bytes, 0),
  );
  assert.equal(
    readFileSync(path.join(root, "game/modimg/a.png")).readUInt32BE(20),
    3,
  );
  assert.throws(
    () =>
      prepareFixture(root, [{ canonical: "a" }], {
        count: 1,
        width: 2,
        height: 3,
      }),
    /已存在/,
  );
  assert.throws(() => assertWorkPath("C:/temp/metrics"), /B 盘/);
  assert.throws(() => assertWorkPath("B:/APMM-next-work/../outside"), /B 盘/);
  const storage = measureStorage("B:/", root);
  assert.ok(storage.availableBytes > 0);
  assert.ok(storage.treeBytes > 0);
});

test("发行输入或载荷被改动时拒绝用它为当前源码背书", () => {
  const base =
    "B:/APMM-next-work/reference-lessons-20261126/metrics/helper-tests";
  mkdirSync(base, { recursive: true });
  const root = mkdtempSync(path.join(base, "build-"));
  writeFileSync(path.join(root, "VERSION"), "1");
  const build = {
    version: "1",
    payload: root,
    zip: path.join(root, "archive.zip"),
    sha256: sha256("zip"),
    bytes: 3,
    files: [{ path: "app.exe", bytes: 1, sha256: sha256("a") }],
    sourceInputs: [{ path: "VERSION", sha256: sha256("1") }],
  };
  writeFileSync(path.join(root, "app.exe"), "a");
  writeFileSync(build.zip, "zip");
  writeFileSync(
    path.join(root, "release-manifest.json"),
    JSON.stringify({
      version: "1",
      files: [{ path: "app.exe", bytes: 1, sha256: sha256("a") }],
    }),
  );
  assert.doesNotThrow(() => validateBuild(build, root, "1"));
  assert.throws(() => validateBuild(build, root, "2"), /版本/);
  writeFileSync(path.join(root, "VERSION"), "2");
  assert.throws(() => validateBuild(build, root, "1"), /摘要/);
  writeFileSync(path.join(root, "VERSION"), "1");
  writeFileSync(path.join(root, "app.exe"), "b");
  assert.throws(() => validateBuild(build, root, "1"), /摘要/);
});

test(
  "ctypes 采样器从 Windows 读取真实创建时间与进程内存",
  { skip: process.platform !== "win32" || !process.env.APMM_TEST_PYTHON },
  () => {
    const result = spawnSync(
      process.env.APMM_TEST_PYTHON,
      [
        "-X",
        "utf8",
        "-B",
        "test/acceptance/reference-process-sampler.py",
        "--pid",
        String(process.pid),
        "--once",
      ],
      { encoding: "utf8", windowsHide: true },
    );
    assert.equal(result.status, 0, result.stderr);
    const rows = result.stdout.trim().split("\n").map(JSON.parse);
    assert.equal(rows[0].rootPid, process.pid);
    assert.ok(rows[0].createdEpochMs > 1_000_000_000_000);
    assert.ok(rows[0].createdEpochMs <= Date.now());
    assert.ok(rows[1].root.peakWorkingSetBytes >= rows[1].root.workingSetBytes);
    assert.ok(rows[1].processes.some((row) => row.pid === process.pid));
  },
);
