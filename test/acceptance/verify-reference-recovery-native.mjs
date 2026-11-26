/** 在本轮发行副本验证故障壳、真实 IPC/URI gate 和只读恢复预检，不接触用户数据。 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
import { copyVerifiedBuild } from "./browser-comments-native-runtime.mjs";
import {
  assertWorkPath,
  makePng,
  measureStorage,
  sha256,
} from "./reference-metrics-helpers.mjs";

const repo = path.resolve(import.meta.dirname, "../..");
const version = readFileSync(path.join(repo, "VERSION"), "utf8").trim();
const launcher = process.env.APMM_BACKGROUND_LAUNCHER;
const python = process.env.APMM_TEST_PYTHON;
assert.ok(
  process.env.APMM_BUILD_REPORT && launcher && python,
  "需要本轮构建报告、已验证独立桌面启动器及 Python",
);
for (const file of [process.env.APMM_BUILD_REPORT, launcher, python]) {
  assertWorkPath(file);
  assert.ok(existsSync(file), `文件不存在：${file}`);
}
const output = assertWorkPath(
  process.env.APMM_RECOVERY_NATIVE_WORK ||
    `B:/APMM-next-work/reference-lessons-20261127/native/recovery-${version}-${randomUUID()}`,
);
assert.ok(
  !existsSync(output),
  "验收目录已存在，请使用新的 APMM_RECOVERY_NATIVE_WORK",
);
mkdirSync(output, { recursive: true });
const results = {
  version,
  buildReport: process.env.APMM_BUILD_REPORT,
  output,
  scenarios: [],
  startedAt: new Date().toISOString(),
};
results.spaceBefore = measureStorage("B:/", output);

/** 快照只读取本轮夹具的普通路径，记录目录及文件摘要以发现搬移、增加和内容修改。 */
function tree(root) {
  const rows = [];
  function visit(full) {
    const info = lstatSync(full);
    assert.ok(!info.isSymbolicLink(), `夹具含链接：${full}`);
    const relative = path.relative(root, full).replaceAll(path.sep, "/");
    if (info.isDirectory()) {
      rows.push([relative, "directory"]);
      for (const name of readdirSync(full).sort()) visit(path.join(full, name));
    } else {
      assert.ok(info.isFile(), `夹具含特殊文件：${full}`);
      rows.push([relative, info.size, sha256(readFileSync(full))]);
    }
  }
  visit(root);
  return rows;
}
function saveJson(file, value) {
  writeFileSync(file, JSON.stringify(value, null, 2), { flag: "wx" });
}
function library(relative, hash) {
  return {
    version: 1,
    settings: { updateAutoCheck: false },
    heroes: {
      "temporary:recovery-probe": {
        sections: {
          temporary: {
            resources: {
              "unmatched:recovery-probe": {
                activeHash: null,
                files: [
                  {
                    hash,
                    ext: ".png",
                    sourceName: "recovery-probe.png",
                    relPath: relative,
                  },
                ],
              },
            },
          },
        },
      },
    },
    monsters: {},
  };
}
async function freePort() {
  return new Promise((resolve, reject) => {
    const server = createServer().once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

/** 此启动链专供故障页，不调用会被 gate 拒绝的 get_data_dir 或等待正常导航。 */
async function launch(appDir, work) {
  const port = await freePort();
  const heartbeat = path.join(work, "heartbeat.jsonl");
  const temp = path.join(work, "temp");
  mkdirSync(temp, { recursive: true });
  const child = spawn(
    python,
    [
      "-X",
      "utf8",
      "-B",
      launcher,
      path.join(appDir, "astral-mod-manager.exe"),
      heartbeat,
    ],
    {
      cwd: appDir,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        ...process.env,
        APMM_WORK_DIR: work,
        TEMP: temp,
        TMP: temp,
        WEBVIEW2_USER_DATA_FOLDER: path.join(work, "webview"),
        WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${port}`,
      },
    },
  );
  let stderr = "";
  child.stderr.on("data", (bytes) => {
    stderr = (stderr + bytes).slice(-65536);
  });
  const exited = new Promise((resolve) => {
    child.once("exit", resolve);
    child.once("error", resolve);
  });
  let browser;
  async function stop() {
    if (child.exitCode === null && child.stdin.writable)
      child.stdin.end("stop\n");
    await Promise.race([
      exited,
      delay(10000).then(() => {
        throw Error("隔离启动器未按协议退出");
      }),
    ]);
    await browser?.close().catch(() => {});
    writeFileSync(path.join(work, "launcher-stderr.log"), stderr);
  }
  try {
    const meta = await new Promise((resolve, reject) => {
      const lines = createInterface({ input: child.stdout });
      const timer = setTimeout(() => {
        lines.close();
        reject(Error("启动器首行 JSON 超时"));
      }, 10000);
      lines.once("line", (line) => {
        clearTimeout(timer);
        lines.close();
        try {
          resolve(JSON.parse(line));
        } catch (error) {
          reject(error);
        }
      });
      child.once("error", reject);
      exited.then(() => {
        clearTimeout(timer);
        lines.close();
        reject(Error(`启动器提前退出：${stderr}`));
      });
    });
    assert.ok(
      meta.pid > 0 && meta.desktop?.startsWith("APMM-"),
      "启动器未返回独立桌面标识",
    );
    const until = Date.now() + 60000;
    while (!browser && Date.now() < until) {
      assert.equal(child.exitCode, null, `隔离启动器提前退出：${stderr}`);
      try {
        browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, {
          timeout: 1000,
        });
      } catch {
        await delay(250);
      }
    }
    assert.ok(browser, "发行 WebView 调试端口未就绪");
    let page;
    while (!page && Date.now() < until) {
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
      if (!page) await delay(200);
    }
    assert.ok(page, "未找到真实 Tauri 页面");
    page.setDefaultTimeout(20000);
    const invoke = (command, args = {}) =>
      page.evaluate(
        async ({ command, args }) => {
          try {
            return {
              ok: true,
              value: await window.__TAURI_INTERNALS__.invoke(command, args),
            };
          } catch (error) {
            return { ok: false, error: String(error) };
          }
        },
        { command, args },
      );
    return { page, invoke, meta, stop, heartbeat };
  } catch (error) {
    await stop();
    throw error;
  }
}

async function expectBlocked(runtime, command, args = {}) {
  const result = await runtime.invoke(command, args);
  assert.equal(result.ok, false, `${command} 不应穿过故障 gate`);
  assert.match(result.error, /启动数据需要核对/);
  return { command, error: result.error };
}
async function expectUri404(page, protocol, file) {
  const url = await page.evaluate(
    ({ protocol, file }) =>
      window.__TAURI_INTERNALS__.convertFileSrc(file, protocol),
    { protocol, file },
  );
  const responsePromise = page.waitForResponse(
    (response) => response.url() === url,
  );
  await page.evaluate((url) => {
    const probe = new Image();
    probe.alt = "故障 URI 探针";
    probe.src = url;
    document.body.append(probe);
  }, url);
  const response = await responsePromise;
  assert.equal(response.status(), 404, `${protocol} 不应绕过故障 gate`);
  return { protocol, status: response.status(), url };
}

async function scenario(kind) {
  const work = path.join(output, kind);
  const { appDir, build } = copyVerifiedBuild(work);
  const data = path.join(appDir, "data");
  const vault = path.join(data, "vault");
  const oldRelative =
    "heroes/temporary-recovery-probe/temporary/recovery-probe.png";
  const oldFile = path.join(vault, ...oldRelative.split("/"));
  const migratedFile = path.join(
    vault,
    "temporary",
    ...oldRelative.slice("heroes/".length).split("/"),
  );
  const png = makePng(2, 2, 5);
  mkdirSync(path.dirname(oldFile), { recursive: true });
  writeFileSync(oldFile, png, { flag: "wx" });
  const probePng = path.join(vault, "read-probe.png");
  writeFileSync(probePng, png, { flag: "wx" });
  const backup = Buffer.from(JSON.stringify(library(oldRelative, sha256(png))));
  writeFileSync(path.join(data, "library.json.bak"), backup, { flag: "wx" });
  const original = Buffer.from(
    kind === "future"
      ? JSON.stringify({
          ...library(oldRelative, sha256(png)),
          version: 999,
          opaqueFutureField: "must-remain",
        })
      : '{"version":1, broken-current-index',
  );
  const index = path.join(data, "library.json");
  writeFileSync(index, original, { flag: "wx" });
  const safety = path.join(data, "safety-points/only-point/keep.bin");
  mkdirSync(path.dirname(safety), { recursive: true });
  writeFileSync(safety, "protected-safety-point", { flag: "wx" });
  const vaultBefore = tree(vault);
  saveJson(path.join(work, "vault-before.json"), vaultBefore);
  writeFileSync(path.join(work, "index-before.bin"), original, { flag: "wx" });
  let runtime;
  const result = { kind, buildVersion: build.version, checks: [] };
  try {
    runtime = await launch(appDir, work);
    result.launch = runtime.meta;
    const { page } = runtime;
    await page
      .getByRole("heading", { name: "启动数据需要核对", exact: true })
      .waitFor();
    assert.equal(
      await page.locator(".nav-item").count(),
      0,
      "故障壳不能挂载正常工作区",
    );
    const status = await runtime.invoke("startup_recovery_status");
    assert.equal(status.ok, true);
    assert.equal(status.value.ready, false);
    assert.equal(status.value.indexState, kind);
    assert.equal(
      path.resolve(status.value.dataRoot).toLowerCase(),
      data.toLowerCase(),
      "运行副本未绑定隔离 data",
    );
    result.checks.push({
      name: "minimal-recovery-ui",
      indexState: status.value.indexState,
    });
    for (const [command, args] of [
      ["workspace_snapshot", {}],
      [
        "settings_set",
        { patch: { modimgPath: path.join(work, "must-not-create") } },
      ],
      [
        "task_execute",
        {
          kind: "images-import",
          title: "必须拒绝的故障探针",
          args: { paths: [probePng] },
        },
      ],
    ])
      result.checks.push(await expectBlocked(runtime, command, args));
    for (const protocol of ["vault", "thumb", "apmm-preview"]) {
      result.checks.push(
        await expectUri404(
          page,
          protocol,
          protocol === "apmm-preview" ? "not-installed/index.html" : probePng,
        ),
      );
    }
    assert.deepEqual(readFileSync(index), original);
    assert.deepEqual(readFileSync(path.join(data, "library.json.bak")), backup);
    assert.deepEqual(tree(vault), vaultBefore);
    assert.ok(
      existsSync(oldFile) && !existsSync(migratedFile),
      "图片协议不应触发旧 temporary 布局迁移",
    );
    assert.ok(
      !existsSync(path.join(data, "cache/thumbnails")),
      "故障壳不能生成缩略图缓存",
    );
    assert.ok(
      !existsSync(path.join(data, "tasks/history.json")),
      "故障壳不能写任务历史",
    );
    result.checks.push({
      name: "protected-index-backup-and-vault-unchanged",
      indexSha256: sha256(original),
      backupSha256: sha256(backup),
    });

    const source = path.join(work, "source-data");
    mkdirSync(path.join(source, "vault"), { recursive: true });
    writeFileSync(path.join(source, "vault/source.png"), png, { flag: "wx" });
    writeFileSync(
      path.join(source, "library.json"),
      JSON.stringify(library("source.png", sha256(png))),
      { flag: "wx" },
    );
    const sourceBefore = tree(source),
      targetBefore = tree(data);
    const preflight = await runtime.invoke("startup_recovery_preflight", {
      source,
    });
    assert.equal(preflight.ok, true);
    assert.equal(preflight.value.ready, true, JSON.stringify(preflight));
    assert.equal(preflight.value.files, 1);
    assert.ok(
      preflight.value.sourceProtected && preflight.value.safetyPointsProtected,
    );
    assert.ok(
      preflight.value.sourceIdentity && preflight.value.destinationIdentity,
    );
    assert.deepEqual(tree(source), sourceBefore);
    assert.deepEqual(tree(data), targetBefore);
    result.checks.push({
      name: "preflight-source-target-safety-points-readonly",
      plan: preflight.value,
    });

    // 只修改本次隔离索引模拟用户外部修复，当前故障进程仍不得跳过重启初始化。
    writeFileSync(
      index,
      JSON.stringify({
        version: 1,
        settings: { updateAutoCheck: false },
        heroes: {},
        monsters: {},
      }),
    );
    await page
      .getByRole("button", { name: "重试启动预检", exact: true })
      .click();
    await page
      .getByText("启动预检已通过，请退出并重新启动应用完成恢复", {
        exact: true,
      })
      .waitFor();
    const retry = await runtime.invoke("startup_recovery_status");
    assert.equal(retry.value.ready, false);
    assert.equal(retry.value.indexState, "restart-required");
    assert.equal(await page.locator(".nav-item").count(), 0);
    await expectBlocked(runtime, "workspace_snapshot");
    assert.deepEqual(readFileSync(path.join(data, "library.json.bak")), backup);
    assert.deepEqual(tree(vault), vaultBefore);
    result.checks.push({
      name: "repaired-index-requires-restart",
      state: retry.value,
    });
    await page.screenshot({
      path: path.join(work, "restart-required.png"),
      fullPage: true,
    });
    result.passed = true;
  } catch (error) {
    result.error = String(error?.stack || error);
    throw error;
  } finally {
    try {
      await runtime?.stop();
    } finally {
      if (runtime && existsSync(runtime.heartbeat)) {
        const rows = readFileSync(runtime.heartbeat, "utf8")
          .trim()
          .split(/\r?\n/)
          .filter(Boolean)
          .map(JSON.parse);
        assert.ok(
          rows.some((row) => row.windowCount > 0),
          "未记录独立桌面实际窗口心跳",
        );
        result.heartbeat = {
          samples: rows.length,
          nonResponding: rows.filter((row) => !row.responding).length,
        };
      }
      results.scenarios.push(result);
      saveJson(path.join(work, "scenario.json"), result);
    }
  }
}

try {
  for (const kind of ["future", "corrupt"]) await scenario(kind);
  results.passed = true;
} catch (error) {
  results.error = String(error?.stack || error);
  process.exitCode = 1;
} finally {
  results.finishedAt = new Date().toISOString();
  results.spaceAfter = measureStorage("B:/", output);
  saveJson(path.join(output, "report.json"), results);
  console.log(
    JSON.stringify(
      {
        passed: results.passed === true,
        output,
        report: path.join(output, "report.json"),
        scenarios: results.scenarios.map(({ kind, passed }) => ({
          kind,
          passed,
        })),
      },
      null,
      2,
    ),
  );
}
