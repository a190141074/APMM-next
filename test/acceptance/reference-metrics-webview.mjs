// 发行 WebView 的 CDP 就绪、前端心跳与真实 Tauri IPC 测量。
// 修改记录：2026-11-27，保留关闭前后的真实任务、界面与窗口诊断。
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** 只拒绝可选预览下载，再点击标题栏；弹窗关闭不能冒充窗口关闭。 */
export async function requestMetricsWindowClose(page) {
  const preview = page.getByRole("dialog", {
    name: "尚未下载预览图",
    exact: true,
  });
  if (await preview.isVisible()) {
    await preview.getByRole("button", { name: "否", exact: true }).click();
    await preview.waitFor({ state: "hidden" });
  }
  await page.locator('button.window-button.close[aria-label="关闭"]').click();
}

/** 从 Tauri 自定义协议 fetch 边界统计真实 IPC 请求体，不改写 invoke API。 */
export function installIpcFetchProbe() {
  const stats = window.__referenceMetricsProbe?.stats;
  if (!stats) throw new Error("IPC 测量状态尚未安装");
  const originalFetch = window.fetch;
  const bodyBytes = (body) => {
    if (body == null) return 0;
    if (typeof body === "string")
      return new TextEncoder().encode(body).byteLength;
    if (body instanceof ArrayBuffer) return body.byteLength;
    if (ArrayBuffer.isView(body)) return body.byteLength;
    if (body instanceof Blob) return body.size;
    if (body instanceof URLSearchParams)
      return new TextEncoder().encode(body.toString()).byteLength;
    return null;
  };
  window.fetch = function (input, init) {
    const inputUrl = typeof input === "string" ? input : input?.url;
    let url;
    try {
      url = new URL(inputUrl, window.location.href);
    } catch {
      return Reflect.apply(originalFetch, this, [input, init]);
    }
    if (url.hostname === "ipc.localhost" || url.protocol === "ipc:") {
      stats.calls += 1;
      const hasInitBody =
        init && Object.prototype.hasOwnProperty.call(init, "body");
      const body = hasInitBody ? init.body : null;
      const bytes = bodyBytes(body);
      if (bytes === null) {
        stats.unmeasuredBodyCount += 1;
      } else {
        stats.bytes += bytes;
        const command = decodeURIComponent(
          url.pathname.split("/").filter(Boolean).at(-1) || "",
        );
        stats.commands[command] = (stats.commands[command] || 0) + bytes;
        stats.commandCalls[command] = (stats.commandCalls[command] || 0) + 1;
      }
    }
    return Reflect.apply(originalFetch, this, [input, init]);
  };
}

/** 只读采集关闭边界；页面已销毁或 IPC 超时时仍返回可写入的诊断。 */
export async function captureCloseState(page, launcher, heartbeatPath, stage) {
  const observed = {
    stage,
    at: Date.now(),
    pageClosed: page.isClosed(),
    launcherExitCode: launcher.exitCode,
    launcherKilled: launcher.killed,
  };
  if (!page.isClosed()) {
    for (const [key, operation] of [
      ["tasks", () => invokeNative(page, "tasks_list")],
      [
        "dom",
        () =>
          page.evaluate(() => ({
            text: document.body.innerText,
            taskCount:
              document.querySelector(".task-count")?.textContent ?? null,
            closeButtons: [
              ...document.querySelectorAll('button[aria-label="关闭"]'),
            ].map((button) => ({
              disabled: button.disabled,
              className: button.className,
            })),
          })),
      ],
    ]) {
      observed[key] = await Promise.race([
        operation().catch((error) => ({ error: String(error) })),
        sleep(1000).then(() => ({ timedOut: true })),
      ]);
    }
  }
  observed.heartbeatTail = existsSync(heartbeatPath)
    ? readFileSync(heartbeatPath, "utf8")
        .trim()
        .split(/\r?\n/)
        .filter(Boolean)
        .slice(-6)
        .map(JSON.parse)
    : [];
  return observed;
}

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

/** 在 WebView 内统计 Tauri IPC 请求体及事件循环延迟。 */
export async function installProbe(page) {
  await page.evaluate(() => {
    if (window.__referenceMetricsProbe) return;
    const stats = {
      calls: 0,
      bytes: 0,
      commands: {},
      commandCalls: {},
      unmeasuredBodyCount: 0,
      heartbeat: [],
    };
    let last = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      stats.heartbeat.push(Math.max(0, now - last - 50));
      last = now;
    }, 50);
    window.__referenceMetricsProbe = { stats, timer };
  });
  await page.evaluate(installIpcFetchProbe);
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
