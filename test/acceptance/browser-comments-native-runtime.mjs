/** 隔离发行 WebView 生命周期，仅启动本轮 B 盘副本，不接管用户桌面。 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";

export const digest = (file) =>
  createHash("sha256").update(readFileSync(file)).digest("hex");
export function copyVerifiedBuild(output) {
  const root = path.resolve(import.meta.dirname, "../..");
  const report = process.env.APMM_BUILD_REPORT;
  assert.ok(report, "必须指定本轮便携构建报告");
  const build = JSON.parse(readFileSync(report, "utf8"));
  assert.equal(
    build.version,
    readFileSync(path.join(root, "VERSION"), "utf8").trim(),
  );
  assert.ok(build.sourceInputs?.length && build.files?.length);
  for (const input of build.sourceInputs)
    assert.equal(digest(path.join(root, input.path)), input.sha256, input.path);
  assert.ok(
    path.resolve(output).toLowerCase().startsWith("b:\\apmm-next-work\\"),
  );
  assert.ok(!existsSync(output), "本轮目录不得已存在");
  const appDir = path.join(output, "app");
  mkdirSync(output, { recursive: true });
  cpSync(build.payload, appDir, { recursive: true });
  for (const file of build.files) {
    assert.equal(readFileSync(path.join(appDir, file.path)).length, file.bytes);
    assert.equal(digest(path.join(appDir, file.path)), file.sha256, file.path);
  }
  assert.notEqual(
    JSON.parse(readFileSync(path.join(appDir, "installation.json"), "utf8"))
      .kind,
    "msi",
  );
  return { appDir, build, report };
}
export async function launchIsolated(appDir, output) {
  const launcher = process.env.APMM_BACKGROUND_LAUNCHER;
  const python = process.env.APMM_TEST_PYTHON;
  assert.ok(
    launcher && python && existsSync(launcher) && existsSync(python),
    "必须指定现有独立桌面启动器及 Python",
  );
  const port = await new Promise((resolve, reject) => {
    const server = createServer().once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
  const temp = path.join(output, "temp");
  mkdirSync(temp, { recursive: true });
  const child = spawn(
    python,
    [
      "-X",
      "utf8",
      "-B",
      launcher,
      path.join(appDir, "astral-mod-manager.exe"),
      path.join(output, "heartbeat.jsonl"),
    ],
    {
      cwd: appDir,
      windowsHide: true,
      stdio: ["pipe", "ignore", "pipe"],
      env: {
        ...process.env,
        TEMP: temp,
        TMP: temp,
        APMM_WORK_DIR: output,
        WEBVIEW2_USER_DATA_FOLDER: path.join(output, "webview"),
        WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
          "--remote-debugging-port=" + port,
      },
    },
  );
  let browser, page, launchError;
  child.once("error", (error) => {
    launchError = error;
  });
  child.stderr.on("data", (bytes) => process.stderr.write(bytes));
  const exited = new Promise((resolve) => {
    child.once("exit", resolve);
    child.once("error", resolve);
  });
  async function stop() {
    await browser?.close().catch(() => {});
    if (child.exitCode === null && !child.killed) child.stdin.end("stop\n");
    await Promise.race([
      exited,
      delay(10_000).then(() => {
        throw Error("独立桌面启动器未退出");
      }),
    ]);
  }
  try {
    for (let attempt = 0; attempt < 120 && !browser; attempt++) {
      if (launchError) throw launchError;
      if (child.exitCode !== null) throw Error("独立桌面启动器提前退出");
      try {
        browser = await chromium.connectOverCDP("http://127.0.0.1:" + port, {
          timeout: 1000,
        });
      } catch {
        await delay(250);
      }
    }
    assert.ok(browser, "发行副本调试端口未就绪");
    for (let attempt = 0; attempt < 120 && !page; attempt++) {
      for (const candidate of browser
        .contexts()
        .flatMap((context) => context.pages()))
        if (
          await candidate
            .evaluate(() => !!window.__TAURI_INTERNALS__)
            .catch(() => false)
        ) {
          page = candidate;
          break;
        }
      if (!page) await delay(250);
    }
    assert.ok(page, "原生 IPC 页面未就绪");
    const call = (command, args = {}) =>
      page.evaluate(
        ({ command, args }) => window.__TAURI_INTERNALS__.invoke(command, args),
        { command, args },
      );
    assert.equal(
      path.resolve(await call("get_data_dir")),
      path.join(appDir, "data"),
    );
    const welcome = page.getByRole("button", {
      name: "先进入工作区",
      exact: true,
    });
    await page.locator('.nav-item[title="预设"]').waitFor();
    await welcome.waitFor({ timeout: 3000 }).catch(() => {});
    if (await welcome.isVisible()) await welcome.click();
    return { page, call, stop, child };
  } catch (error) {
    await stop();
    throw error;
  }
}
