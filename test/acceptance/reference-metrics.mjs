// 发行 WebView 的真实性能/故障验收：固定 B 盘夹具、真实 IPC、独立桌面与原生进程采样。
import assert from "node:assert/strict";
import { createServer } from "node:net";
import { spawn, spawnSync } from "node:child_process";
import { createInterface } from "node:readline";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import {
  assertWorkPath,
  measureStorage,
  prepareFixture,
  summarize,
  summarizeMemory,
  validateBuild,
} from "./reference-metrics-helpers.mjs";
import {
  attachWebView,
  incrementalLogCount,
  installProbe,
  invokeNative,
  waitForSync,
} from "./reference-metrics-webview.mjs";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const repo = path.resolve(import.meta.dirname, "../..");
const expectedVersion = readFileSync(path.join(repo, "VERSION"), "utf8").trim();
const buildReportPath = process.env.APMM_BUILD_REPORT;
const launcherPath = process.env.APMM_BACKGROUND_LAUNCHER;
const python = process.env.APMM_TEST_PYTHON;
const samplerPath = path.join(
  import.meta.dirname,
  "reference-process-sampler.py",
);
const metricsRoot = assertWorkPath(
  process.env.APMM_METRICS_WORK ||
    `B:/APMM-next-work/reference-lessons-20261126/metrics/${expectedVersion}-${randomUUID()}`,
);
const reportPath =
  process.env.APMM_REFERENCE_METRICS_REPORT ||
  path.join(metricsRoot, "reference-metrics.json");
const cdpPollUpperBoundMs = Number(
  process.env.APMM_CDP_POLL_TIMEOUT_MS || 90000,
);
const count = Number(process.env.APMM_METRICS_RESOURCE_COUNT || 128);
const width = Number(process.env.APMM_METRICS_IMAGE_WIDTH || 512);
const height = Number(process.env.APMM_METRICS_IMAGE_HEIGHT || 512);
const rounds = (process.env.APMM_METRICS_ROUNDS || "cold,warm")
  .split(",")
  .filter(Boolean);
assert.deepEqual(
  rounds,
  ["cold", "warm"],
  "固定测量顺序为首次冷态与缓存保留后的暖态",
);
assert.ok(
  buildReportPath && launcherPath && python,
  "需要 APMM_BUILD_REPORT、独立桌面启动器与固定 Python",
);
assertWorkPath(buildReportPath);
assertWorkPath(launcherPath);
assertWorkPath(python);
assertWorkPath(reportPath);
const build = JSON.parse(readFileSync(buildReportPath, "utf8"));
validateBuild(build, repo, expectedVersion);
assert.ok(
  path.resolve(build.payload).toLowerCase().startsWith("b:\\apmm-next-work\\"),
  "发行载荷必须在 B 盘",
);
assert.ok(
  !existsSync(metricsRoot) && !existsSync(reportPath),
  "指标目标已存在；为保护旧证据，请改用新的 APMM_METRICS_WORK",
);
mkdirSync(metricsRoot, { recursive: true });

async function freePort() {
  return await new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

function processCreation(pid) {
  const result = spawnSync(
    python,
    ["-X", "utf8", "-B", samplerPath, "--pid", String(pid), "--once"],
    { encoding: "utf8", windowsHide: true },
  );
  assert.equal(result.status, 0, result.stderr);
  const rows = result.stdout.trim().split(/\r?\n/).map(JSON.parse);
  assert.ok(rows[0]?.createdEpochMs, "无法从 GetProcessTimes 获取进程创建时间");
  return { createdEpochMs: rows[0].createdEpochMs, firstSample: rows[1] };
}

async function runRound(label, appDir, gamePath, fixture, profilePath) {
  const output = assertWorkPath(path.join(metricsRoot, label));
  mkdirSync(output, { recursive: true });
  const debugPort = await freePort();
  const heartbeatPath = path.join(output, "launcher-heartbeat.jsonl");
  const samplePath = path.join(output, "process-samples.jsonl");
  const previousLogCount = incrementalLogCount(appDir);
  const launchStartedAt = Date.now();
  const launcher = spawn(
    python,
    [
      "-X",
      "utf8",
      "-B",
      launcherPath,
      path.join(appDir, "astral-mod-manager.exe"),
      heartbeatPath,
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
        WEBVIEW2_USER_DATA_FOLDER: profilePath,
        WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${debugPort}`,
      },
    },
  );
  launcher.stderr.on("data", (bytes) => process.stderr.write(bytes));
  const launcherExit = new Promise((resolve) => launcher.once("exit", resolve));
  let browser;
  let sampler;
  let result;
  try {
    const native = await new Promise((resolve, reject) => {
      const lines = createInterface({ input: launcher.stdout });
      lines.once("line", (line) => {
        lines.close();
        resolve(JSON.parse(line));
      });
      launcher.once("error", reject);
      launcher.once("exit", (code) =>
        reject(new Error(`独立桌面启动失败：${code}`)),
      );
    });
    assert.ok(native.desktop, "启动器必须返回独立 Windows desktop 标识");
    const processInfo = processCreation(native.pid);
    sampler = spawn(
      python,
      [
        "-X",
        "utf8",
        "-B",
        samplerPath,
        "--pid",
        String(native.pid),
        "--interval-ms",
        "200",
        "--output",
        samplePath,
      ],
      { windowsHide: true, stdio: ["ignore", "ignore", "pipe"] },
    );
    sampler.stderr.on("data", (bytes) => process.stderr.write(bytes));
    const samplerStartedAfterCreateMs = Date.now() - processInfo.createdEpochMs;
    const attached = await attachWebView(
      chromium,
      debugPort,
      cdpPollUpperBoundMs,
    );
    browser = attached.browser;
    const page = attached.page;
    page.setDefaultTimeout(180000);
    await installProbe(page);
    await page.locator(".overview-version-card").first().waitFor();
    const welcome = page.getByRole("button", {
      name: "先进入工作区",
      exact: true,
    });
    const hasWelcome = await welcome.isVisible().catch(() => false);
    const firstAction = hasWelcome
      ? welcome
      : page.locator(".nav-item").first();
    await firstAction.waitFor({ state: "visible" });
    assert.ok(await firstAction.isEnabled(), "首个可交互控件尚未启用");
    const firstInteractiveMs = Math.max(
      0,
      Math.round(Date.now() - processInfo.createdEpochMs),
    );
    if (hasWelcome) await welcome.click();
    const workspaceInteractiveMs = Math.max(
      0,
      Math.round(Date.now() - processInfo.createdEpochMs),
    );
    const actualDataDir = await invokeNative(page, "get_data_dir");
    assert.equal(
      path.resolve(actualDataDir).toLowerCase(),
      path.resolve(appDir, "data").toLowerCase(),
      "发行包必须使用隔离副本的数据目录",
    );
    const initial = await invokeNative(page, "workspace_snapshot");
    assert.equal(
      initial.version,
      build.version,
      "运行中的真实发行包版本不匹配",
    );
    const settled = await waitForSync(page, appDir, gamePath, previousLogCount);
    const final = await invokeNative(page, "workspace_snapshot");
    const probe = await page.evaluate(() => {
      const value = window.__referenceMetricsProbe;
      clearInterval(value.timer);
      return value.stats;
    });
    const samples = [
      processInfo.firstSample,
      ...(existsSync(samplePath)
        ? readFileSync(samplePath, "utf8")
            .trim()
            .split(/\r?\n/)
            .filter(Boolean)
            .map(JSON.parse)
        : []),
    ];
    assert.ok(samples.length, "没有获得 Windows 进程树采样");
    const heartbeat = summarize(probe.heartbeat);
    const memory = summarizeMemory(samples);
    result = {
      label,
      createdEpochMs: processInfo.createdEpochMs,
      launchToLauncherLineMs: Date.now() - launchStartedAt,
      cdpConnectPollMs: attached.connectPollMs,
      cdpPollAttempts: attached.connectAttempts,
      cdpPollUpperBoundMs,
      cdpPageDiscoveryUpperBoundMs: cdpPollUpperBoundMs,
      cdpPageDiscoveryMs: attached.pageDiscoveryMs,
      cdpPageDiscoveryAttempts: attached.pageDiscoveryAttempts,
      firstInteractiveMs,
      workspaceInteractiveMs,
      backgroundCompletion: {
        backendElapsedMs: settled.backendElapsedMs,
        observedAfterReadyMs: settled.observedAfterReadyMs,
        completedAtUnixSeconds: settled.logTimestampUnixSeconds,
        timestampResolutionMs: settled.logResolutionMs,
      },
      initialResources: initial.resources?.length ?? null,
      dataDirectory: actualDataDir,
      finalResources: final.resources?.length ?? null,
      finalFiles:
        final.resources?.reduce((total, row) => total + row.files.length, 0) ??
        null,
      ipc: {
        method:
          "installed wrapper around the real WebView2 __TAURI_INTERNALS__.invoke",
        encoding: "UTF-8(JSON.stringify({command,args}))",
        includes: "real command and args for invokes after instrumentation",
        excludes: "CDP transport and Playwright control traffic",
        calls: probe.calls,
        utf8JsonBytes: probe.bytes,
        byCommand: probe.commands,
      },
      uiHeartbeatMs: heartbeat,
      heartbeatSampler: {
        intervalMs: 50,
        measurement: "WebView2 setInterval lateness beyond nominal interval",
        samples: probe.heartbeat.length,
      },
      memory,
      memorySampler: {
        method:
          "GetProcessTimes, GetProcessMemoryInfo, Toolhelp32 process-tree snapshots",
        intervalMs: 200,
        samplerStartedAfterCreateMs,
        treeWorkingSetIsSumReadSequentiallyWithinSampleWindow: true,
        unreadableProcessesExcluded: true,
      },
      fixture: {
        schema: fixture.schema,
        count: fixture.count,
        width: fixture.width,
        height: fixture.height,
        totalPngBytes: fixture.totalPngBytes,
        sha256: fixture.sha256,
      },
      backgroundStatus: settled.status,
      cacheState:
        label === "cold"
          ? {
              appData: "new isolated data",
              webviewProfile: "new profile",
              osFileCache: "uncontrolled",
            }
          : {
              appData: "retained from cold round",
              webviewProfile: "retained from cold round",
              osFileCache: "uncontrolled",
            },
    };
    assert.ok(probe.heartbeat.length >= 10, "WebView 心跳样本不足");
    assert.equal(
      result.finalFiles,
      count,
      "真实后台扫描识别的 PNG 数量与固定夹具不符",
    );
    const close = page.getByRole("button", { name: "关闭", exact: true });
    await close.click();
    const naturalExit = await Promise.race([
      launcherExit,
      sleep(8000).then(() => null),
    ]);
    assert.notEqual(naturalExit, null, "关闭窗口后发行进程未自行退出");
    result.naturalExitCode = naturalExit;
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (launcher.exitCode === null && launcher.stdin.writable)
      launcher.stdin.end("stop\n");
    const exitResult = await Promise.race([
      launcherExit,
      sleep(8000).then(() => null),
    ]);
    assert.notEqual(exitResult, null, "独立桌面启动器关闭后未退出");
    if (sampler && !sampler.killed) sampler.kill();
    if (result) {
      const rows = existsSync(heartbeatPath)
        ? readFileSync(heartbeatPath, "utf8")
            .trim()
            .split(/\r?\n/)
            .filter(Boolean)
            .map(JSON.parse)
        : [];
      result.nativeWindowMessage = {
        samples: rows.length,
        nonResponding: rows.filter((row) => !row.responding).length,
        latencyMs: summarize(rows.map((row) => row.latencyMs)),
      };
      assert.ok(rows.length, "独立桌面窗口消息心跳没有样本");
    }
  }
  return result;
}

const appDir = path.join(metricsRoot, "app");
const gamePath = path.join(metricsRoot, "game/modimg");
const profilePath = path.join(metricsRoot, "webview");
const storageBefore = measureStorage("B:/", metricsRoot);
cpSync(build.payload, appDir, { recursive: true });
mkdirSync(path.join(appDir, "data"), { recursive: true });
const gameFixture = prepareFixture(
  metricsRoot,
  JSON.parse(readFileSync(path.join(repo, "config/resources.json"), "utf8")),
  { count, width, height },
);
writeFileSync(
  path.join(appDir, "data/library.json"),
  JSON.stringify({
    version: 1,
    settings: { updateAutoCheck: false, modimgPath: gamePath },
    heroes: {},
    monsters: {},
  }),
);
const report = {
  schema: 1,
  kind: "reference-lessons-L12-runtime-metrics",
  version: expectedVersion,
  generatedAt: new Date().toISOString(),
  host: {
    platform: process.platform,
    arch: process.arch,
    node: process.version,
    os: os.version(),
    release: os.release(),
  },
  boundary: {
    windowsOnly: true,
    realPortablePayload: true,
    hiddenDesktopRequired: true,
    cdpPollUpperBoundMs,
    percentileDefinition: "nearest rank",
    noPerformanceOptimizationClaim: true,
  },
  build: {
    version: build.version,
    payload: build.payload,
    zip: build.zip,
    sha256: build.sha256,
    sourceInputs: build.sourceInputs,
  },
  fixtureConfig: { count, width, height, rounds, workRoot: metricsRoot },
  rounds: [],
  fixture: {
    kind: gameFixture.kind,
    count,
    width,
    height,
    totalPngBytes: gameFixture.totalPngBytes,
    sha256: gameFixture.sha256,
  },
  storage: { before: storageBefore },
};
try {
  for (const label of rounds)
    report.rounds.push(
      await runRound(label, appDir, gamePath, gameFixture, profilePath),
    );
  report.storage.after = measureStorage("B:/", metricsRoot);
  writeFileSync(reportPath, JSON.stringify(report, null, 2));
  report.storage.after = measureStorage("B:/", metricsRoot);
  writeFileSync(reportPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ reportPath, rounds: report.rounds.length }));
} catch (error) {
  report.error = {
    message: error instanceof Error ? error.stack : String(error),
  };
  report.storage.after = measureStorage("B:/", metricsRoot);
  writeFileSync(reportPath, JSON.stringify(report, null, 2));
  report.storage.after = measureStorage("B:/", metricsRoot);
  writeFileSync(reportPath, JSON.stringify(report, null, 2));
  console.error(report.error.message);
  process.exitCode = 1;
}
