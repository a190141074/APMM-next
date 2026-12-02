// 用发行副本的真实启动、WebView 与任务入口核对历史回执和待处理的更新问题。
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { work } from "../../tools/work-paths.mjs";
import {
  copyVerifiedBuild,
  digest,
  launchIsolated,
} from "./browser-comments-native-runtime.mjs";

const output = path.resolve(work, "update-recovery-native", randomUUID());
const completed = "新版工作区已成功启动";
const issue = "没有匹配的终态回执";
const reports = [];
const save = (file, value) =>
  writeFileSync(file, JSON.stringify(value, null, 2));

function fixture(mode) {
  const directory = path.join(output, mode);
  const { appDir, build } = copyVerifiedBuild(directory);
  const data = path.join(appDir, "data");
  const updates = path.join(data, "updates");
  const stage = path.join(
    directory,
    "previous-work",
    "staging",
    "application-update-" + randomUUID(),
  );
  const source = path.join(stage, "payload");
  mkdirSync(source, { recursive: true });
  mkdirSync(updates, { recursive: true });
  save(path.join(data, "library.json"), {
    version: 1,
    heroes: {},
    monsters: {},
    settings: { updateAutoCheck: false, previewDownloadPrompt: false },
  });
  const receipt = {
    schema: 1,
    id: randomUUID(),
    version: "0.4.18",
    kind: "portable",
    source,
    destination: appDir,
    backup: path.join(stage, "backup"),
    data_directory: data,
    pid: 0,
    installer: null,
    files: build.files,
    existed: build.files.map((file) => file.path),
    status: "complete",
    message: completed,
  };
  const job = path.join(stage, "job.json");
  const pending = path.join(updates, "pending.json");
  save(job, receipt);
  save(pending, { job });
  let archived;
  if (mode !== "unresolved") {
    save(path.join(updates, "ack-" + receipt.id + ".json"), {
      ready: true,
      version: receipt.version,
    });
    if (mode === "already-read")
      archived = path.join(updates, "result-read-" + randomUUID() + ".json");
    save(archived || path.join(updates, "last-result.json"), receipt);
  }
  return { directory, appDir, updates, receipt, pending, job, archived, build };
}

function errorsFor(appDir) {
  const log = path.join(appDir, "data/logs/astral-mod-manager.jsonl");
  if (!existsSync(log)) return [];
  return readFileSync(log, "utf8")
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((line) => JSON.parse(line))
    .filter((row) => row.operation === "update.recovery");
}

async function inspect(mode) {
  const { directory, appDir, updates, receipt, pending, job, archived, build } =
    fixture(mode);
  const oldJobDigest = digest(job);
  const oldReceiptDigest = archived && digest(archived);
  // 提前建立本轮启动器传入的当前暂存根，使未结记录能复现实际路径校验提示。
  mkdirSync(path.join(directory, "temp/apmm-next-work/staging"), {
    recursive: true,
  });
  const runtime = await launchIsolated(appDir, directory);
  const { page, call } = runtime;
  try {
    const trigger = page.getByRole("button", { name: "任务进程", exact: true });
    const badge = trigger.locator(".task-count");
    const body = mode === "unresolved" ? issue : completed;
    const title = mode === "unresolved" ? "更新状态读取失败" : "软件更新结果";
    const popup = page.locator(".task-popover");
    const full = page.locator(".task-page");
    const expected = mode !== "already-read";
    let presetTask;
    if (expected) await badge.waitFor();
    if (mode !== "unresolved") {
      for (let n = 0; n < 60 && existsSync(pending); n++) await delay(100);
      assert.equal(existsSync(pending), false, "已完成的更新仍被列为待恢复");
      assert.equal(errorsFor(appDir).length, 0, "启动重放了旧更新的路径错误");
    }
    if (!expected) {
      assert.equal(await call("update_startup_status"), null);
      assert.equal(
        await page
          .locator(".toast")
          .filter({ hasText: /更新恢复|新版工作区已成功启动/ })
          .count(),
        0,
      );
      assert.equal(await badge.count(), 0, "已读回执重新点亮了任务角标");
      const id = await call("task_execute", {
        title: "创建局部预设",
        kind: "preset-create",
        args: { name: "原生验收", scope: "local", selected: [] },
      });
      for (let n = 0; n < 100; n++) {
        presetTask = (await call("tasks_list")).find((task) => task.id === id);
        if (presetTask?.status === "failed") break;
        await delay(100);
      }
      assert.equal(presetTask?.status, "failed");
      assert.equal(presetTask.message, "请选择预设槽位");
    }
    await page
      .getByRole("button", { name: "任务进程", exact: true })
      .and(page.getByTitle("1 项提醒", { exact: true }))
      .waitFor();
    const badgeBefore = await badge.allTextContents();
    await trigger.click();
    await popup.waitFor();
    if (expected) {
      await popup.getByText(body, { exact: false }).last().waitFor();
      assert.ok(
        (await popup.innerText()).includes(title) ||
          (await popup.getByLabel(title).count()),
      );
      await page.screenshot({ path: path.join(directory, "popover.png") });
    } else {
      assert.equal(await popup.getByText(body, { exact: false }).count(), 0);
      assert.equal(await popup.getByText(issue, { exact: false }).count(), 0);
      await popup.getByRole("heading", { name: presetTask.title }).waitFor();
      await popup
        .getByText(presetTask.message, { exact: true })
        .first()
        .waitFor();
      await page.screenshot({ path: path.join(directory, "task-popover.png") });
    }
    await popup.getByRole("button", { name: "展开任务进程" }).click();
    await full.waitFor();
    if (expected) {
      await full.getByText(body, { exact: false }).last().waitFor();
      if (mode === "unread")
        assert.ok((await full.innerText()).includes(receipt.version));
      await page.screenshot({ path: path.join(directory, "task-page.png") });
    } else
      await full.getByRole("heading", { name: presetTask.title }).waitFor();
    await badge.waitFor({ state: "hidden" });
    if (mode === "unresolved") {
      assert.equal(existsSync(pending), true);
      assert.ok(errorsFor(appDir).some((row) => row.message.includes(issue)));
    } else {
      assert.equal(await call("update_startup_status"), null, "回执被领取多次");
      const read = readdirSync(updates).filter((name) =>
        name.startsWith("result-read-"),
      );
      assert.equal(read.length, 1);
      assert.deepEqual(
        JSON.parse(readFileSync(path.join(updates, read[0]), "utf8")),
        receipt,
      );
      if (archived) assert.equal(digest(archived), oldReceiptDigest);
    }
    assert.equal(digest(job), oldJobDigest, "历史工作根被修改");
    reports.push({
      mode,
      version: build.version,
      sha256: build.sha256,
      badgeBefore,
      badgeAfter: await badge.allTextContents(),
      pending: existsSync(pending),
      presetTask: presetTask && {
        status: presetTask.status,
        message: presetTask.message,
      },
      recoveryErrors: errorsFor(appDir).map((row) => row.message),
      directory,
    });
  } catch (error) {
    save(path.join(directory, "failure.json"), {
      message: String(error),
      visibleText: await page.locator("body").innerText().catch(() => ""),
      recoveryErrors: errorsFor(appDir),
    });
    throw error;
  } finally {
    await runtime.stop();
  }
  if (mode === "unread") {
    // 保留首轮心跳，第二次进程继续使用同一隔离安装和 WebView 用户资料。
    renameSync(
      path.join(directory, "heartbeat.jsonl"),
      path.join(directory, "heartbeat-first.jsonl"),
    );
    const next = await launchIsolated(appDir, directory);
    try {
      assert.equal(await next.call("update_startup_status"), null);
      const trigger = next.page.getByRole("button", {
        name: "任务进程",
        exact: true,
      });
      assert.equal(await trigger.locator(".task-count").count(), 0);
      await next.page
        .getByRole("navigation")
        .getByRole("button", { name: "任务", exact: true })
        .click();
      const card = next.page
        .locator(".task-page")
        .getByRole("article", { name: "软件更新结果" });
      await card.getByText(completed, { exact: true }).waitFor();
      assert.equal(await card.count(), 1);
      reports.at(-1).restart = { workbench: appDir, count: 1, unread: 0 };
    } finally {
      await next.stop();
    }
  }
}

for (const mode of ["already-read", "unread", "unresolved"])
  await inspect(mode);
save(path.join(output, "report.json"), reports);
console.log(JSON.stringify({ output, reports }));
