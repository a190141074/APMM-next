import {
  portableBuildReport,
  prepareParent,
  reportDir,
  work,
} from "../../tools/work-paths.mjs";
// 在独立 Windows 桌面上验证便携版原位更新、启动确认与数据保留。
// Modified by OpenAI - 2026-12-09
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:net";
import { chromium } from "playwright";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { randomUUID, createHash } from "node:crypto";
import path from "node:path";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";

/** 公开发现模式必须由旧二进制检查并下载，再核对真实下载收据和隔离文件。 */
export async function discoverPublicUpdate({
  call,
  expectedVersion,
  currentVersion,
  build,
  appDir,
  record,
  sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}) {
  const receiptFile = path.join(appDir, "data/updates/download-receipt.json");
  assert.ok(!existsSync(receiptFile), "公开发现模式禁止预填下载收据");
  record({ phase: "public-check" });
  const check = await call("update_check");
  record({ publicCheck: check });
  assert.equal(
    check.currentVersion,
    currentVersion,
    "必须由本次旧二进制执行更新检查",
  );
  assert.equal(
    check.latestVersion,
    expectedVersion,
    "旧版实际检查出的最新版本必须为 " + expectedVersion,
  );
  assert.equal(check.available, true, "旧版必须能发现可用更新");
  const id = await call("task_execute", {
    kind: "update-download",
    title: "原生公开更新发现验收",
    args: { version: expectedVersion, platform: "win-x86_64" },
  });
  record({ phase: "public-download", downloadTaskId: id });
  let completed;
  for (let attempt = 0; attempt < 1200; attempt++) {
    const task = (await call("tasks_list")).find((value) => value.id === id);
    if (task && !["queued", "running"].includes(task.status)) {
      record({ downloadTask: task });
      assert.equal(
        task.status,
        "completed",
        task.message || JSON.stringify(task),
      );
      completed = task;
      break;
    }
    await sleep(250);
  }
  assert.ok(completed, "公开更新下载任务超时");
  const receipt = await call("update_download_status");
  record({ downloadReceipt: receipt });
  assert.equal(
    receipt?.version,
    expectedVersion,
    "真实下载收据版本必须匹配目标",
  );
  assert.equal(receipt.kind, "portable", "隔离便携版必须下载便携更新包");
  assert.equal(typeof receipt.path, "string", "下载收据缺少路径");
  const cache = path.resolve(appDir, "data/cache/downloads");
  const relative = path.relative(cache, path.resolve(receipt.path));
  assert.ok(
    relative &&
      relative !== ".." &&
      !relative.startsWith(".." + path.sep) &&
      !path.isAbsolute(relative),
    "下载路径必须在本次隔离缓存内",
  );
  assert.equal(
    realpathSync(receipt.path),
    path.join(realpathSync(cache), relative),
    "隔离下载路径不得越过重解析链接",
  );
  assert.equal(
    path.resolve(completed.result),
    path.resolve(receipt.path),
    "任务结果与下载收据路径必须一致",
  );
  assert.deepEqual(
    JSON.parse(readFileSync(receiptFile, "utf8")),
    receipt,
    "IPC 收据必须来自真实落盘记录",
  );
  assert.equal(receipt.bytes, build.bytes, "下载大小必须匹配本轮发行报告");
  assert.equal(
    receipt.sha256,
    build.sha256,
    "下载 SHA-256 必须匹配本轮发行报告",
  );
  const bytes = readFileSync(receipt.path);
  assert.equal(bytes.length, receipt.bytes, "实际下载文件大小不符");
  assert.equal(
    createHash("sha256").update(bytes).digest("hex"),
    receipt.sha256,
    "实际下载文件摘要不符",
  );
  record({ phase: "public-download-verified", publicDownloadVerified: true });
  return receipt;
}
async function main() {
  const root = path.resolve(import.meta.dirname, "../..");
  const launcher = process.env.APMM_BACKGROUND_LAUNCHER;
  const python = process.env.APMM_TEST_PYTHON;
  assert.ok(
    launcher && python,
    "请指定能保持到更新结束的独立桌面启动器与 Python",
  );
  const build = JSON.parse(readFileSync(portableBuildReport, "utf8"));
  const incoming = process.env.APMM_UPDATE_INCOMING_ZIP;
  const publicVersion = process.env.APMM_UPDATE_PUBLIC_CHECK_VERSION;
  if (publicVersion) {
    assert.equal(
      publicVersion,
      build.version,
      "公开更新目标必须与本轮发行报告版本一致",
    );
    assert.match(publicVersion, /^\d+\.\d+\.\d+$/);
    assert.ok(
      process.env.APMM_UPDATE_BASE_ZIP,
      "公开更新发现验收必须提供真实旧版 ZIP",
    );
    assert.ok(!incoming, "公开发现模式禁止用本地 INCOMING_ZIP 替代远端下载");
  }
  if (incoming) {
    build.zip = incoming;
    build.bytes = readFileSync(incoming).length;
    build.sha256 = createHash("sha256")
      .update(readFileSync(incoming))
      .digest("hex");
  }
  const output = path.join(work, "app-update-validation", randomUUID());
  assert.ok(
    path.resolve(output).toLowerCase().startsWith("b:\\apmm-next-work\\"),
  );
  const appDir = path.join(output, "app");
  const evidenceFile = prepareParent(
    path.join(output, "verification-update-app.json"),
  );
  const evidence = {
    output,
    mode: publicVersion ? "public-discovery" : "isolated-receipt",
    status: "running",
    expectedVersion: build.version,
    phase: "prepare",
    startupAcknowledged: false,
  };
  const record = (patch) => {
    Object.assign(evidence, patch);
    writeFileSync(evidenceFile, JSON.stringify(evidence, null, 2));
  };
  record({});
  if (process.env.APMM_UPDATE_BASE_ZIP) {
    mkdirSync(appDir, { recursive: true });
    // 仅接受本地发行 ZIP 作为隔离夹具，并按发行清单移除便携包前缀。
    const extractPackage = [
      "import json",
      "import hashlib",
      "import sys",
      "import zipfile",
      "from pathlib import Path, PurePosixPath",
      "archive = zipfile.ZipFile(sys.argv[1])",
      "output = Path(sys.argv[2])",
      "names = archive.namelist()",
      "assert len(names) == len(set(names)), 'ZIP 包含重复路径'",
      "manifests = [name for name in names if PurePosixPath(name).name == 'release-manifest.json']",
      "assert len(manifests) == 1, 'ZIP 必须含有唯一发行清单'",
      "manifest_name = manifests[0]",
      "prefix = manifest_name[:-len('release-manifest.json')]",
      "prefix_path = PurePosixPath(prefix[:-1]) if prefix else PurePosixPath()",
      "assert not prefix or (len(prefix_path.parts) == 1 and prefix_path.parts[0] not in {'.', '..'} and chr(92) not in prefix and ':' not in prefix)",
      "manifest = json.loads(archive.read(manifest_name))",
      "records = {prefix + item['path']: item for item in manifest['files']}",
      "expected = set(records) | {manifest_name}",
      "assert set(names) == expected, 'ZIP 成员与发行清单不一致'",
      "assert len({item.casefold() for item in records}) == len(records), 'ZIP 路径在 Windows 上冲突'",
      "for name in expected:",
      "    relative = name[len(prefix):]",
      "    path = PurePosixPath(relative)",
      "    assert not path.is_absolute() and path.as_posix() == relative and '..' not in path.parts and chr(92) not in name and ':' not in relative",
      "    if name != manifest_name:",
      "        record = records[name]",
      "        data = archive.read(name)",
      "        assert len(data) == record['bytes'] and hashlib.sha256(data).hexdigest() == record['sha256'], '文件与发行清单摘要不符'",
      "    destination = output.joinpath(*path.parts)",
      "    destination.parent.mkdir(parents=True, exist_ok=True)",
      "    destination.write_bytes(archive.read(name))",
    ].join("\n");
    const unzip = spawnSync(
      process.env.APMM_BUILD_PYTHON || "python",
      [
        "-X",
        "utf8",
        "-c",
        extractPackage,
        process.env.APMM_UPDATE_BASE_ZIP,
        appDir,
      ],
      { windowsHide: true, encoding: "utf8" },
    );
    assert.equal(unzip.status, 0, unzip.stderr);
  } else cpSync(build.payload, appDir, { recursive: true });
  mkdirSync(path.join(appDir, "data/updates"), { recursive: true });
  writeFileSync(
    path.join(appDir, "data/library.json"),
    JSON.stringify({
      version: 1,
      heroes: {},
      monsters: {},
      settings: { updateAutoCheck: false, previewDownloadPrompt: false },
    }),
  );
  writeFileSync(path.join(appDir, "data/keep.txt"), "user-data-must-survive");
  writeFileSync(path.join(appDir, "unrelated.txt"), "not-a-release-file");
  if (!publicVersion)
    writeFileSync(
      path.join(appDir, "data/updates/download-receipt.json"),
      JSON.stringify({
        version: build.version,
        path: build.zip,
        bytes: build.bytes,
        sha256: build.sha256,
      }),
    );
  const debugPort = await new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
  const env = {
    ...process.env,
    APMM_WORK_DIR: work,
    TEMP: path.join(work, "temp"),
    TMP: path.join(work, "temp"),
    WEBVIEW2_USER_DATA_FOLDER: path.join(output, "webview"),
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS:
      "--remote-debugging-port=" + debugPort,
  };
  mkdirSync(env.TEMP, { recursive: true });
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
    { cwd: appDir, env, stdio: ["pipe", "pipe", "inherit"], windowsHide: true },
  );
  child.stdout.resume();
  child.stdin.on("error", () => {});
  let launchError;
  child.once("error", (error) => {
    launchError = error;
  });
  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  let browser;
  async function connect() {
    for (let i = 0; i < 120; i++) {
      try {
        return await chromium.connectOverCDP("http://127.0.0.1:" + debugPort, {
          timeout: 1200,
        });
      } catch {
        if (launchError) throw launchError;
        if (child.exitCode !== null)
          throw new Error("独立桌面启动器提前退出：" + child.exitCode);
        await delay(500);
      }
    }
    throw Error("更新验收的 WebView 未启动");
  }
  try {
    browser = await connect();
    const page = browser.contexts().flatMap((c) => c.pages())[0];
    await page
      .getByRole("button", { name: "先进入工作区", exact: true })
      .click();
    const before = await page.evaluate(() =>
      window.__TAURI_INTERNALS__.invoke("workspace_snapshot"),
    );
    record({ phase: "workspace-ready", fromVersion: before.version });
    let assetPath = build.zip;
    if (publicVersion) {
      const receipt = await discoverPublicUpdate({
        call: (command, args = {}) =>
          page.evaluate(
            ({ command, args }) =>
              window.__TAURI_INTERNALS__.invoke(command, args),
            { command, args },
          ),
        expectedVersion: publicVersion,
        currentVersion: before.version,
        build,
        appDir,
        record,
      });
      assetPath = receipt.path;
    }
    record({ phase: "apply", assetPath });
    let applyError;
    await page
      .evaluate(
        ({ version, assetPath }) =>
          window.__TAURI_INTERNALS__.invoke("update_apply", {
            version,
            assetPath,
          }),
        { version: build.version, assetPath },
      )
      .catch((e) => {
        applyError = String(e);
      });
    if (
      applyError &&
      !/closed|destroyed|navigation|disconnected/i.test(applyError)
    )
      throw Error(applyError);
    await browser.close().catch(() => {});
    let job;
    const updates = path.join(appDir, "data/updates");
    for (let i = 0; i < 300; i++) {
      // 隔离库只执行一次更新；工作区领取回执后仍可从已读文件核对终态。
      for (const name of readdirSync(updates)) {
        if (name !== "last-result.json" && !name.startsWith("result-read-"))
          continue;
        try {
          const receipt = JSON.parse(
            readFileSync(path.join(updates, name), "utf8"),
          );
          if (
            receipt.version === build.version &&
            path.resolve(receipt.destination) === appDir
          )
            job = receipt;
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
        }
      }
      if (job) break;
      await delay(250);
    }
    assert.equal(job?.status, "complete", JSON.stringify(job));
    assert.equal(
      readFileSync(path.join(appDir, "data/keep.txt"), "utf8"),
      "user-data-must-survive",
    );
    assert.equal(
      readFileSync(path.join(appDir, "unrelated.txt"), "utf8"),
      "not-a-release-file",
    );
    const installedManifest = JSON.parse(
      readFileSync(path.join(appDir, "release-manifest.json"), "utf8"),
    );
    for (const file of installedManifest.files) {
      const hash = createHash("sha256")
        .update(readFileSync(path.join(appDir, file.path)))
        .digest("hex");
      assert.equal(hash, file.sha256);
    }
    browser = await connect();
    const restarted = browser.contexts().flatMap((c) => c.pages())[0];
    const snapshot = await restarted.evaluate(() =>
      window.__TAURI_INTERNALS__.invoke("workspace_snapshot"),
    );
    assert.equal(snapshot.version, build.version);
    const taskTrigger = restarted.getByRole("button", {
      name: "任务进程",
      exact: true,
    });
    await taskTrigger.locator(".task-count").waitFor();
    await taskTrigger.click();
    const receipt = restarted
      .locator(".task-popover")
      .getByRole("article", { name: "软件更新结果" });
    await receipt.getByRole("heading", { name: "软件更新已完成" }).waitFor();
    await receipt.getByText("v" + build.version, { exact: true }).waitFor();
    await receipt.getByText(job.message, { exact: true }).waitFor();
    await taskTrigger.locator(".task-count").waitFor({ state: "hidden" });
    await restarted.screenshot({ path: path.join(output, "update-task.png") });
    const report = {
      ...evidence,
      output,
      status: job.status,
      version: snapshot.version,
      fromVersion: before.version,
      sameVersionFixture: before.version === build.version,
      userDataPreserved: true,
      unrelatedFilePreserved: true,
      startupAcknowledged: true,
      updateTaskVisible: true,
    };
    record(report);
    writeFileSync(
      prepareParent(path.join(reportDir, "verification-update-app.json")),
      JSON.stringify(report, null, 2),
    );
    console.log(JSON.stringify(report));
    await restarted
      .evaluate(() =>
        window.__TAURI_INTERNALS__.invoke("plugin:window|close", {
          label: "main",
        }),
      )
      .catch(() => {});
  } catch (error) {
    record({ status: "failed", error: String(error), stack: error.stack });
    console.error(JSON.stringify({ report: evidenceFile, ...evidence }));
    throw error;
  } finally {
    await browser?.close().catch(() => {});
    const stopped = new Promise((resolve) => child.once("close", resolve));
    child.stdin.end();
    if (child.exitCode === null) {
      const timer = setTimeout(() => child.kill(), 10000);
      timer.unref();
      await stopped;
      clearTimeout(timer);
    }
    record({ launcherStopped: true, launcherExitCode: child.exitCode });
  }
}
if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  await main();
