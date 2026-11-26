// 发行 WebView 的 CDP 就绪、前端心跳与真实 Tauri IPC 测量。
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 在有界轮询内连接发行 WebView，并定位已注入 Tauri IPC 的应用页。 */
export async function attachWebView(chromium, debugPort, timeoutMs) {
  const connectStarted = Date.now();
  let browser;
  let connectAttempts = 0;
  while (!browser && Date.now() - connectStarted < timeoutMs) {
    connectAttempts += 1;
    try {
      browser = await chromium.connectOverCDP(`http://127.0.0.1:${debugPort}`);
    } catch {
      await sleep(250);
    }
  }
  if (!browser) throw new Error(`CDP 连接在 ${timeoutMs} ms 上界内未就绪`);

  const pageStarted = Date.now();
  let pageAttempts = 0;
  while (Date.now() - pageStarted < timeoutMs) {
    pageAttempts += 1;
    for (const page of browser
      .contexts()
      .flatMap((context) => context.pages())) {
      if (page.isClosed() || page.url().startsWith("devtools:")) continue;
      if (
        await page
          .evaluate(() => !!window.__TAURI_INTERNALS__)
          .catch(() => false)
      )
        return {
          browser,
          page,
          connectPollMs: Date.now() - connectStarted,
          connectAttempts,
          pageDiscoveryMs: Date.now() - pageStarted,
          pageDiscoveryAttempts: pageAttempts,
        };
    }
    await sleep(250);
  }
  await browser.close().catch(() => {});
  throw new Error(`CDP 页面轮询超时（${timeoutMs} ms，${pageAttempts} 次）`);
}

/** 在 WebView 内统计实际 invoke 参数的 UTF-8 JSON 字节及事件循环延迟。 */
export async function installProbe(page) {
  await page.evaluate(() => {
    if (window.__referenceMetricsProbe) return;
    const internals = window.__TAURI_INTERNALS__;
    const original = internals.invoke.bind(internals);
    const stats = { calls: 0, bytes: 0, commands: {}, heartbeat: [] };
    internals.invoke = (command, args) => {
      const payload = JSON.stringify({ command, args });
      const bytes = new TextEncoder().encode(payload).byteLength;
      stats.calls += 1;
      stats.bytes += bytes;
      stats.commands[command] = (stats.commands[command] || 0) + bytes;
      return original(command, args);
    };
    let last = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      stats.heartbeat.push(Math.max(0, now - last - 50));
      last = now;
    }, 50);
    window.__referenceMetricsProbe = { stats, timer };
  });
}

/** 通过发行 WebView 原始 invoke 发出真实 IPC 调用。 */
export async function invokeNative(page, command, args = {}) {
  return await page.evaluate(
    ({ command, args }) => window.__TAURI_INTERNALS__.invoke(command, args),
    { command, args },
  );
}

/** 读取本轮原生后台同步完成记录的数量，用来区分冷/暖启动。 */
export function incrementalLogCount(appDir) {
  const file = path.join(appDir, "data/logs/astral-mod-manager.jsonl");
  if (!existsSync(file)) return 0;
  return readFileSync(file, "utf8")
    .split(/\r?\n/)
    .filter(Boolean)
    .map(JSON.parse)
    .filter((row) => row.operation === "directory.incremental").length;
}

/** 等待真实同步完成，并同时返回程序记录的后台耗时和轮询观测时长。 */
export async function waitForSync(page, appDir, gamePath, previousLogCount) {
  const started = Date.now();
  while (Date.now() - started < 180000) {
    const status = await invokeNative(page, "directory_sync_status");
    if (status.lastError) throw new Error(`后台同步失败：${status.lastError}`);
    if (
      !status.running &&
      status.phase === "idle" &&
      status.paths.some(
        (value) =>
          path.resolve(value).toLowerCase() ===
          path.resolve(gamePath).toLowerCase(),
      ) &&
      incrementalLogCount(appDir) > previousLogCount
    ) {
      const logs = readFileSync(
        path.join(appDir, "data/logs/astral-mod-manager.jsonl"),
        "utf8",
      )
        .split(/\r?\n/)
        .filter(Boolean)
        .map(JSON.parse)
        .filter((row) => row.operation === "directory.incremental");
      const completed = logs.at(-1);
      return {
        observedAfterReadyMs: Date.now() - started,
        status,
        backendElapsedMs: JSON.parse(completed.detail).elapsedMs,
        logTimestampUnixSeconds: completed.timestamp,
        logResolutionMs: 1000,
      };
    }
    await sleep(200);
  }
  throw new Error("目录后台同步未完成");
}
