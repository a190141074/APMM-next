/** 在真实库副本上测量发行 WebView 的预设冷/热捕获、主线程响应及取消，不写真实游戏。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  existsSync,
  readFileSync,
  renameSync,
  writeFileSync,
  statfsSync,
} from "node:fs";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";
import { cloneRealLibrary } from "./browser-comments-real-library.mjs";
import {
  copyVerifiedBuild,
  launchIsolated,
} from "./browser-comments-native-runtime.mjs";

const output = path.join(
  process.env.APMM_WORK_DIR || "B:/APMM-next-work",
  "browser-comments-scale",
  randomUUID(),
);
const { appDir, build, report } = copyVerifiedBuild(output);
let session,
  fixture,
  passed = false;
const errors = [],
  runs = [],
  interactions = [],
  pageErrors = [];
const freeBefore = statfsSync(output, { bigint: true });
const nav = (title) => session.page.locator('.nav-item[title="' + title + '"]');
async function taskState(id) {
  return (await session.call("tasks_list")).find((row) => row.id === id);
}
async function measureProbe(start) {
  if (start)
    return session.page.evaluate(() => {
      const probe = {
        start: performance.now(),
        gaps: [],
        longTasks: [],
        last: performance.now(),
        visibility: document.visibilityState,
      };
      probe.timer = setInterval(() => {
        const now = performance.now();
        probe.gaps.push(now - probe.last);
        probe.last = now;
      }, 50);
      if (PerformanceObserver.supportedEntryTypes.includes("longtask")) {
        probe.observer = new PerformanceObserver((list) =>
          probe.longTasks.push(
            ...list.getEntries().map((row) => ({
              startMs: row.startTime - probe.start,
              durationMs: row.duration,
            })),
          ),
        );
        probe.observer.observe({ type: "longtask", buffered: false });
      }
      window.__presetScaleProbe = probe;
    });
  return session.page.evaluate(() => {
    const p = window.__presetScaleProbe;
    clearInterval(p.timer);
    p.observer?.disconnect();
    const sorted = p.gaps.slice().sort((a, b) => a - b);
    return {
      elapsedMs: performance.now() - p.start,
      visibility: p.visibility,
      samples: sorted.length,
      timerTargetMs: 50,
      maxTimerGapMs: sorted.at(-1) || null,
      p95TimerGapMs:
        sorted[Math.max(0, Math.ceil(sorted.length * 0.95) - 1)] || null,
      longTasks: p.longTasks,
      longTaskTotalMs: p.longTasks.reduce(
        (sum, row) => sum + row.durationMs,
        0,
      ),
    };
  });
}
function clearOwnCache(label) {
  const cache = path.join(appDir, "data/cache/directory-verification-v1.json");
  if (existsSync(cache))
    renameSync(
      cache,
      path.join(output, "verification-cache-before-" + label + ".json"),
    );
}
async function enqueue(name) {
  const started = performance.now();
  const id = await session.call("task_execute", {
    kind: "preset-create",
    title: name,
    args: { name, scope: "global", selected: [] },
  });
  return { id, enqueueMs: performance.now() - started, started };
}
async function observe(
  request,
  { cancelRunning = false, interact = false } = {},
) {
  const samples = [];
  let last,
    task,
    cancelAccepted = false,
    interaction;
  while (performance.now() - request.started < 180000) {
    task = await taskState(request.id);
    assert.ok(task, "任务快照缺失");
    const atMs = performance.now() - request.started;
    const state = [
      task.status,
      task.phase,
      task.canCancel,
      task.done,
      task.total,
    ].join(":");
    if (state !== last) {
      samples.push({
        atMs,
        status: task.status,
        phase: task.phase,
        done: task.done,
        total: task.total,
        canCancel: task.canCancel,
      });
      last = state;
    }
    if (
      task.status === "running" &&
      task.phase === "scan" &&
      cancelRunning &&
      !cancelAccepted
    ) {
      await session.call("task_cancel", { id: task.id });
      cancelAccepted = true;
    }
    if (
      task.status === "running" &&
      task.phase === "scan" &&
      interact &&
      !interaction
    ) {
      interaction = (async () => {
        const started = performance.now();
        await nav("设置").click();
        await session.page
          .getByRole("heading", { name: "设置", exact: true })
          .waitFor();
        const ended = performance.now();
        const observed = await taskState(request.id);
        const result = {
          name: "扫描期间打开设置",
          requestPhase: "scan",
          elapsedMs: ended - started,
          statusAfter: observed.status,
          phaseAfter: observed.phase,
        };
        interactions.push(result);
        assert.equal(
          result.statusAfter,
          "running",
          "设置页面必须在扫描任务仍运行时完成交互",
        );
        await session.page.screenshot({
          path: path.join(output, "settings-during-scan.png"),
        });
      })();
    }
    if (!["queued", "running"].includes(task.status)) break;
    await delay(50);
  }
  assert.ok(
    task && !["queued", "running"].includes(task.status),
    "规模任务等待超时",
  );
  await interaction;
  const phases = [];
  for (let index = 0; index < samples.length; index++) {
    const sample = samples[index],
      next = samples[index + 1];
    if (index === 0 || samples[index - 1].phase !== sample.phase)
      phases.push({ phase: sample.phase, firstObservedMs: sample.atMs });
    if (!next || next.phase !== sample.phase)
      phases.at(-1).lastObservedMs = sample.atMs;
  }
  const totalMs = performance.now() - request.started;
  for (let index = 0; index < phases.length; index++)
    phases[index].observedDurationMs =
      (phases[index + 1]?.firstObservedMs ?? totalMs) -
      phases[index].firstObservedMs;
  return {
    id: task.id,
    enqueueMs: request.enqueueMs,
    totalMs,
    status: task.status,
    message: task.message,
    items: task.result?.items?.length || 0,
    samples,
    phases,
    cancelAccepted,
  };
}
try {
  fixture = cloneRealLibrary(appDir, output);
  assert.ok(fixture.summary.fullSizePng > 128, "必须包含真实尺寸图片");
  session = await launchIsolated(appDir, output);
  session.page.on("pageerror", (error) => pageErrors.push(error.message));
  const initial = await session.call("workspace_snapshot");
  assert.equal(initial.version, build.version);
  if (process.env.APMM_SCALE_RESOLVE_CONFLICTS === "1")
    await fixture.quarantineGameConflicts(session.call, initial);
  const initialPresets = initial.settings.presets.length;
  await nav("预设").click();
  // 冷缓存指应用校验缓存为空；复制和启动已触及OS文件缓存，不能声称磁盘冷启动。
  clearOwnCache("cancel");
  await measureProbe(true);
  const cancellation = await observe(await enqueue("真实库扫描中取消"), {
    cancelRunning: true,
  });
  cancellation.probe = await measureProbe(false);
  runs.push({ label: "cancel-during-scan", ...cancellation });
  assert.ok(cancellation.cancelAccepted);
  assert.equal(cancellation.status, "cancelled");
  assert.equal(
    (await session.call("workspace_snapshot")).settings.presets.length,
    initialPresets,
  );
  clearOwnCache("cold");
  for (const label of ["cold-validation-cache", "warm-1", "warm-2", "warm-3"]) {
    await nav("预设").click();
    await measureProbe(true);
    const request = await enqueue("真实库规模验收：" + label);
    let queuedCancel;
    if (label === "cold-validation-cache") {
      queuedCancel = await enqueue("排队取消不得保存");
      await session.call("task_cancel", { id: queuedCancel.id });
    }
    const measured = await observe(request, {
      interact: label === "cold-validation-cache",
    });
    measured.probe = await measureProbe(false);
    runs.push({ label, ...measured });
    assert.equal(measured.status, "completed", JSON.stringify(measured));
    if (queuedCancel) {
      const cancelled = await observe(queuedCancel);
      assert.equal(cancelled.status, "cancelled");
      runs.push({ label: "cancel-queued", ...cancelled });
    }
  }
  const final = await session.call("workspace_snapshot");
  assert.equal(final.settings.presets.length, initialPresets + 4);
  assert.ok(interactions.length === 1, "未观察到扫描阶段的页面操作");
  assert.deepEqual(pageErrors, []);
  fixture.assertGameCopyUnchanged();
  fixture.assertSourcesUnchanged();
  passed = true;
} catch (error) {
  errors.push(error.stack || String(error));
  process.exitCode = 1;
} finally {
  await session?.page
    .screenshot({ path: path.join(output, "last-state.png") })
    .catch(() => {});
  await session?.stop().catch((error) => {
    errors.push(String(error));
    passed = false;
    process.exitCode = 1;
  });
  try {
    fixture?.assertGameCopyUnchanged();
    fixture?.assertSourcesUnchanged();
  } catch (error) {
    errors.push(String(error));
    passed = false;
    process.exitCode = 1;
  }
  const logFile = path.join(appDir, "data/logs/astral-mod-manager.jsonl");
  const diagnostics = existsSync(logFile)
    ? readFileSync(logFile, "utf8")
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line))
        .filter((row) => row.operation === "preset.create")
        .map((row) => ({ ...row, detail: JSON.parse(row.detail) }))
    : [];
  const heartbeats = existsSync(path.join(output, "heartbeat.jsonl"))
    ? readFileSync(path.join(output, "heartbeat.jsonl"), "utf8")
        .trim()
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line))
    : [];
  const freeAfter = statfsSync(output, { bigint: true });
  const result = {
    passed,
    version: build.version,
    buildReport: report,
    output,
    source: fixture?.summary,
    conflictResolution: fixture?.conflictResolution(),
    cacheMeaning: "冷/热仅指应用校验缓存；OS文件缓存未清空",
    timingMeaning: "阶段来自50ms任务轮询，边界为观测值而非内部精确耗时",
    runs,
    interactions,
    diagnostics,
    nativeHeartbeat: {
      samples: heartbeats.length,
      nonResponding: heartbeats.filter((row) => !row.responding).length,
      maxLatencyMs: Math.max(0, ...heartbeats.map((row) => row.latencyMs)),
    },
    freeBeforeBytes: String(freeBefore.bavail * freeBefore.bsize),
    freeAfterBytes: String(freeAfter.bavail * freeAfter.bsize),
    pageErrors,
    errors,
  };
  writeFileSync(
    path.join(output, "report.json"),
    JSON.stringify(result, null, 2),
  );
  console.log(
    JSON.stringify(
      {
        passed,
        output,
        source: result.source,
        runs: runs.map(({ label, totalMs, status, probe }) => ({
          label,
          totalMs,
          status,
          probe,
        })),
        errors,
      },
      null,
      2,
    ),
  );
}
