/** 原生补验共用隔离目录、发行校验、空间账本与自有进程生命周期，不改产品状态。 */
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statfsSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  copyVerifiedBuild,
  launchIsolated,
} from "./browser-comments-native-runtime.mjs";
import { createFixture } from "./browser-comments-native-fixture.mjs";

export const json = (file) => JSON.parse(readFileSync(file, "utf8"));
export const hash = (value) => createHash("sha256").update(value).digest("hex");
export const fileHash = (file) => hash(readFileSync(file));
export const samePath = (left, right) =>
  path.toNamespacedPath(path.resolve(left)).toLowerCase() ===
  path.toNamespacedPath(path.resolve(right)).toLowerCase();
export function inside(file, root = "B:/APMM-next-work") {
  const relative = path.relative(path.resolve(root), path.resolve(file));
  assert.ok(
    relative &&
      relative !== ".." &&
      !relative.startsWith(".." + path.sep) &&
      !path.isAbsolute(relative),
    "路径必须位于本轮B盘根内",
  );
  return path.resolve(file);
}
export function tree(directory) {
  if (!existsSync(directory)) return {};
  const result = {};
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    assert.ok(!lstatSync(file).isSymbolicLink(), "夹具禁止重解析链接");
    if (entry.isDirectory())
      for (const [name, value] of Object.entries(tree(file)))
        result[entry.name + "/" + name] = value;
    else
      result[entry.name] = {
        bytes: lstatSync(file).size,
        sha256: fileHash(file),
      };
  }
  return result;
}
export function space() {
  return Object.fromEntries(
    ["B:/", "C:/", "D:/"].map((drive) => {
      try {
        const value = statfsSync(drive);
        return [drive, value.bavail * value.bsize];
      } catch (error) {
        return [drive, { unavailable: error.code }];
      }
    }),
  );
}
function bytes(directory) {
  if (!existsSync(directory)) return 0;
  const value = lstatSync(directory);
  if (value.isSymbolicLink()) return 0;
  if (!value.isDirectory()) return value.size;
  return readdirSync(directory).reduce((sum, name) => {
    try {
      return sum + bytes(path.join(directory, name));
    } catch (error) {
      if (error.code === "ENOENT") return sum;
      throw error;
    }
  }, 0);
}
export const resource = (
  library,
  canonical = "UT_HandCard_10007",
  entity = "10007",
) => library.heroes[entity].sections.hand_card.resources[canonical];
export const activeArgs = (
  hash,
  canonical = "UT_HandCard_10007",
  heroId = "10007",
) => ({ heroId, sectionKey: "hand_card", canonical, hash });
export const decisions = (session) =>
  session.items.map((item) => ({
    id: item.id,
    selected: item.selected,
    target: item.row.target || null,
  }));
export async function accept(run, session, apply = false) {
  return run.runtime.call("import_session_review", {
    args: {
      id: session.id,
      revision: session.revision,
      decisions: decisions(session),
      apply,
      accept: true,
    },
  });
}
export async function completed(runtime, id, expected = "completed") {
  for (let n = 0; n < 1800; n++) {
    const task = (await runtime.call("tasks_list")).find(
      (value) => value.id === id,
    );
    if (task && !["queued", "running"].includes(task.status)) {
      assert.equal(task.status, expected, JSON.stringify(task));
      return task;
    }
    await delay(100);
  }
  throw Error("真实任务超时");
}
export async function task(run, kind, args, expected = "completed") {
  return completed(
    run.runtime,
    await run.runtime.call("task_execute", {
      kind,
      title: "参考计划原生补验：" + kind,
      args,
    }),
    expected,
  );
}
/** 硬退出要求真实事件与磁盘逐项提交事实同时成立，不能把审查态退出计为提交中退出。 */
export function requirePartialCommit(session, event) {
  assert.equal(event.kind, "import-session");
  assert.equal(event.phase, "between-items");
  assert.equal(event.status, "running");
  assert.equal(session.state, "committing");
  const done = session.items.filter(
    (item) => item.phase === "completed" && item.result?.ok,
  );
  assert.ok(
    done.length > 0 &&
      done.length < session.items.filter((item) => item.selected).length,
    "必须已提交部分且仍有未完成项",
  );
  return done.map((item) => item.id);
}
export function rustChild(run, name, environment, exitCode) {
  const binary = process.env.APMM_RUST_TEST_BINARY;
  assert.ok(
    binary && existsSync(binary),
    "必须显式指定本轮已核验APMM_RUST_TEST_BINARY",
  );
  const temp = path.join(run.output, "child-temp");
  mkdirSync(temp, { recursive: true });
  const result = spawnSync(binary, ["--exact", name, "--nocapture"], {
    cwd: run.appDir,
    windowsHide: true,
    encoding: "utf8",
    timeout: 120000,
    env: {
      ...process.env,
      ASTRAL_DEV_DATA_DIR: run.data,
      APMM_WORK_DIR: run.output,
      TEMP: temp,
      TMP: temp,
      ...environment,
    },
  });
  const evidence = {
    name,
    binary,
    binarySha256: fileHash(binary),
    exitCode: result.status,
    signal: result.signal,
    stdout: result.stdout,
    stderr: result.stderr,
    error: result.error?.message,
  };
  run.save("child-" + name.split("::").at(-1) + ".json", evidence);
  assert.equal(result.status, exitCode, JSON.stringify(evidence));
  assert.ok(!result.error);
  return evidence;
}
export class NativeRun {
  constructor(name, fixture = true) {
    for (const key of [
      "APMM_BUILD_REPORT",
      "APMM_BACKGROUND_LAUNCHER",
      "APMM_TEST_PYTHON",
    ])
      assert.ok(
        process.env[key] && existsSync(process.env[key]),
        "必须指定存在的" + key,
      );
    this.beforeSpace = space();
    const work = inside(
      process.env.APMM_WORK_DIR ||
        "B:/APMM-next-work/reference-lessons-completion-20261127",
    );
    this.output = path.join(work, name, randomUUID());
    Object.assign(this, copyVerifiedBuild(this.output));
    this.data = path.join(this.appDir, "data");
    this.libraryPath = path.join(this.data, "library.json");
    this.checks = [];
    this.errors = [];
    this.launcherPids = [];
    this.evidence = {};
    this.runtimeTools = Object.fromEntries(
      ["APMM_BACKGROUND_LAUNCHER", "APMM_TEST_PYTHON"].map((key) => [
        key,
        { path: process.env[key], sha256: fileHash(process.env[key]) },
      ]),
    );
    if (fixture) this.fixture = createFixture(this.appDir, this.output);
  }
  library() {
    return json(this.libraryPath);
  }
  save(name, value) {
    writeFileSync(
      inside(path.join(this.output, name), this.output),
      JSON.stringify(value, null, 2),
    );
  }
  manifest(id) {
    return json(path.join(this.data, "import-sessions", id, "manifest.json"));
  }
  async start(name) {
    assert.ok(!this.runtime);
    this.runtime = await launchIsolated(
      this.appDir,
      path.join(this.output, name),
    );
    this.launcherPids.push(this.runtime.child.pid);
    this.runtime.page.on("pageerror", (error) =>
      this.errors.push(String(error)),
    );
    const snapshot = await this.runtime.call("workspace_snapshot");
    assert.equal(snapshot.version, this.build.version);
    assert.equal(path.resolve(snapshot.dataDir), this.data);
    if (this.library().settings.modimgPath)
      inside(this.library().settings.modimgPath, this.output);
    return snapshot;
  }
  async stop() {
    if (!this.runtime) return;
    await this.runtime.stop();
    assert.notEqual(this.runtime.child.exitCode, null);
    this.runtime = undefined;
  }
  async hardExit(session, event) {
    const completedIds = requirePartialCommit(session, event);
    const runtime = this.runtime,
      child = runtime.child;
    assert.ok(
      this.launcherPids.includes(child.pid) &&
        child.exitCode === null &&
        !child.killed,
    );
    this.save("pre-hard-exit.json", {
      event,
      session,
      completedIds,
      launcherPid: child.pid,
    });
    const exit = new Promise((resolve, reject) => {
      const timeout = setTimeout(
        () => reject(Error("本次启动器硬退出超时")),
        10000,
      );
      child.once("exit", (code, signal) => {
        clearTimeout(timeout);
        resolve({ code, signal });
      });
    });
    assert.equal(
      child.kill(),
      true,
      "只终止本次拥有的Python启动器，其Job关闭负责结束app树",
    );
    this.evidence.hardExit = { launcherPid: child.pid, ...(await exit) };
    if (!runtime.page.isClosed())
      await runtime.page.waitForEvent("close", { timeout: 10000 });
    assert.equal(
      runtime.page.isClosed(),
      true,
      "必须观察到本次app树的WebView已关闭",
    );
    await runtime.page
      .context()
      .browser()
      .close()
      .catch(() => {});
    this.runtime = undefined;
  }
  async finish(error) {
    if (error) this.errors.push(String(error.stack || error));
    await this.runtime?.page
      .screenshot({ path: path.join(this.output, "last-state.png") })
      .catch(() => {});
    await this.stop().catch((failure) => this.errors.push(String(failure)));
    const result = {
      passed: this.errors.length === 0,
      output: this.output,
      version: this.build.version,
      buildReport: this.report,
      launcherPids: this.launcherPids,
      checks: this.checks,
      errors: this.errors,
      evidence: this.evidence,
      runtimeTools: this.runtimeTools,
      beforeSpace: this.beforeSpace,
      afterSpace: space(),
      outputBytes: bytes(this.output),
      preserved: true,
    };
    this.save("report.json", result);
    console.log(JSON.stringify(result, null, 2));
    if (!result.passed) process.exitCode = 1;
    return result;
  }
}
