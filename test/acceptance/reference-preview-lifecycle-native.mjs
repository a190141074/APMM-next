/** 真实发行 WebView 的多图/切项/关闭离页验收；只在新的 B 盘副本操作，不清缓存或强制 GC。 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { NativeRun, tree, inside } from "./reference-native-helpers.mjs";
import { summarizeMemory } from "./reference-metrics-helpers.mjs";
import { createPreviewFixture } from "./reference-preview-lifecycle-fixture.mjs";
import {
  installPreviewProbe,
  observeObjectUrls,
  requireDecodedImages,
  requireReleasedPreview,
  parseProcessSamples,
  requireFinalObjectUrlRelease,
} from "./reference-preview-lifecycle-helpers.mjs";

for (const key of [
  "APMM_WORK_DIR",
  "APMM_BUILD_REPORT",
  "APMM_BACKGROUND_LAUNCHER",
  "APMM_TEST_PYTHON",
]) {
  assert.ok(process.env[key], "必须显式提供 " + key);
  inside(process.env[key]);
}
const run = new NativeRun("preview-lifecycle", false);
const fixture = createPreviewFixture(run);
const samples = [],
  requests = [],
  lateRequests = [];
let sampler, samplerExit, cdp, failure;
const samplePath = path.join(run.output, "process-samples.jsonl");
const selector = '[id="part-hand_card/UT_HandCard_10007"]';
const boundaries = [
  "图片使用真实 vault/thumb 协议；夹具为 24 张确定性 1024×1024 RGBA PNG，不读取玩家资源。",
  "候选缩略图实际自然尺寸与原图1024×1024分别记录；不能把源PNG总大小当作同时驻留解码内存。",
  "对象URL账本只观察真实createObjectURL/revokeObjectURL，不创建合成Blob、不替产品撤销URL。计数0仅覆盖当前无Blob的产品路径。",
  "DOM引用与近似RGBA像素字节不是浏览器缓存/GPU或完整内存。CDP heap不含全部原生解码与GPU内存。",
  "200ms进程树取样从原生连接后开始，Python启动器为根且包含其app/WebView后代；逐进程读取可能漏瞬时峰值。",
  "所有内存样本均为post-ready，不能覆盖启动/CDP接入前的峰值；DOM观察器、事件账本、截图和采样本身有额外开销。",
  "不强制GC，不清浏览器/OS缓存，不以WS是否回落判定泄漏，不宣称全部内存释放或性能提升。",
  "只覆盖宿主AssetImage/PanZoomImage资源预览；本轮不重打或加载独立UI预览插件，不能代替插件iframe实测。",
];

async function measure(label, imageSelector) {
  const dom = await run.runtime.page.evaluate(
    (value) => globalThis.__previewLifecycle.snapshot(value),
    imageSelector,
  );
  let memory;
  try {
    memory = cdp
      ? {
          heap: await cdp.send("Runtime.getHeapUsage"),
          dom: await cdp.send("Memory.getDOMCounters"),
        }
      : { unavailable: "CDP session unavailable" };
  } catch (error) {
    memory = { unavailable: String(error) };
  }
  const sample = { label, ...dom, cdp: memory };
  samples.push(sample);
  run.save("webview-samples.json", samples);
  return sample;
}

async function enterDetail() {
  const page = run.runtime.page;
  await page.locator('.nav-item[title="卡面"]').click();
  const search = page.getByRole("combobox", { name: "搜索资源" });
  await search.fill("10007");
  await search.press("Enter");
  await page.locator(selector).waitFor();
  assert.equal(
    await page.locator(selector + " .candidate-tools").count(),
    fixture.count,
  );
}

async function loadMany(round) {
  const page = run.runtime.page;
  const images = page
    .locator(selector + " .candidate-tools")
    .locator("..")
    .locator(".candidate-apply img");
  assert.equal(await images.count(), fixture.count);
  for (let index = 0; index < fixture.count; index++) {
    await images.nth(index).scrollIntoViewIfNeeded();
    await images.nth(index).evaluate((image) => {
      if (image.complete && image.naturalWidth > 0) return;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(Error("真实PNG解码超时")), 30000);
        image.addEventListener(
          "load",
          () => {
            clearTimeout(timer);
            resolve();
          },
          { once: true },
        );
        image.addEventListener(
          "error",
          () => {
            clearTimeout(timer);
            reject(Error("真实PNG解码失败"));
          },
          { once: true },
        );
      });
    });
  }
  const sample = await measure(
    "multi-image-" + round,
    selector + " .candidate:has(.candidate-tools) .candidate-apply img",
  );
  requireDecodedImages(sample, fixture.count);
  assert.equal(
    new Set(sample.previewImages.map((image) => image.source)).size,
    fixture.count,
  );
  run.checks.push(`第${round + 1}轮${fixture.count}张真实候选缩略图均完成解码`);
}

async function compareItems(round) {
  const page = run.runtime.page;
  for (let item = 0; item < 4; item++) {
    const file = fixture.files[round * 4 + item];
    await page
      .getByRole("button", { name: "比较 " + file.sourceName, exact: true })
      .click();
    const dialog = page.getByRole("dialog");
    const comparison = dialog.locator(".comparison");
    await comparison.waitFor();
    const images = comparison.locator("img");
    assert.equal(await images.count(), 2, "比较弹窗应展示官方原图和候选图");
    await page.waitForFunction(() =>
      [...document.querySelectorAll(".comparison img")].every(
        (image) =>
          image.complete &&
          image.naturalWidth === 1024 &&
          image.naturalHeight === 1024,
      ),
    );
    const sample = await measure(
      "compare-" + round + "-" + item,
      ".comparison img",
    );
    requireDecodedImages(sample, 2);
    assert.ok(
      sample.previewImages.every(
        (row) =>
          row.naturalWidth === fixture.width &&
          row.naturalHeight === fixture.height,
      ),
    );
    await dialog.getByRole("button", { name: "关闭", exact: true }).click();
    await comparison.waitFor({ state: "detached" });
    const closed = await measure(
      "dialog-closed-" + round + "-" + item,
      ".comparison img",
    );
    assert.equal(closed.previewImages.length, 0);
  }
}

/** 只延迟真实协议请求，不改响应；离页后放行，再观察迟到结果是否重建界面或URL。 */
async function delayedLeave(round) {
  const page = run.runtime.page,
    file = fixture.files[12 + round];
  const target = file;
  const targetPath = path.join(run.data, "vault", file.relPath);
  const encodedTargetName = encodeURIComponent(path.basename(targetPath));
  let observed, release, ended;
  const held = new Promise((resolve) => {
    observed = resolve;
  });
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const terminal = new Promise((resolve) => {
    ended = resolve;
  });
  const row = {
    round,
    targetKind: "candidate",
    hash: target.sha256 || target.hash,
    path: targetPath,
    interceptedAt: null,
  };
  const pattern = "http://vault.localhost/**";
  const handler = async (route) => {
    const requestUrl = new URL(route.request().url());
    if (
      requestUrl.hostname !== "vault.localhost" ||
      !requestUrl.pathname.endsWith(encodedTargetName)
    )
      return route.continue();
    row.url = route.request().url();
    row.host = requestUrl.hostname;
    row.interceptedAt = Date.now();
    observed();
    await gate;
    row.releasedAt = Date.now();
    try {
      await route.continue();
      row.continueResult = "continued";
      const response = await route.request().response();
      row.responseStatus = response?.status() ?? null;
      row.terminalResult = response
        ? String((await response.finished()) || "finished")
        : String(
            route.request().failure()?.errorText ||
              "cancelled-without-response",
          );
    } catch (error) {
      row.continueResult = String(error);
      row.terminalResult = "route-cancelled";
    }
    row.handlerEndedAt = Date.now();
    ended();
  };
  await page.route(pattern, handler);
  try {
    await page
      .getByRole("button", { name: "比较 " + file.sourceName, exact: true })
      .click();
    const dialog = page.getByRole("dialog");
    const comparison = dialog.locator(".comparison");
    await comparison.waitFor();
    await Promise.race([
      held,
      delay(15000).then(() => {
        throw Error("未捕获真实vault请求；不能用空场景证明迟到释放");
      }),
    ]);
    await dialog
      .getByRole("button", { name: "关闭", exact: true })
      .click();
    await page.locator('.nav-item[title="总览"]').click();
    await page
      .locator(".detail-page, .comparison")
      .waitFor({ state: "detached" });
    await delay(100);
    const left = await measure("left-before-late-release-" + round);
    assert.equal(left.previewImages.length, 0);
    row.leftAt = left.at;
    release();
    await Promise.race([
      terminal,
      delay(15000).then(() => {
        throw Error("迟到协议请求未观察到完成或取消");
      }),
    ]);
    for (const wait of [500, 1000, 1500]) {
      await delay(wait);
      const settled = await measure(`late-settled-${round}-${wait}`);
      requireReleasedPreview(left, settled);
    }
    assert.ok(row.releasedAt >= row.leftAt);
    await page.screenshot({
      path: path.join(run.output, `left-round-${round}.png`),
    });
    lateRequests.push(row);
  } finally {
    release();
    await page.unroute(pattern, handler);
  }
}

try {
  await run.start("runtime");
  const page = run.runtime.page;
  page.setDefaultTimeout(45000);
  sampler = spawn(
    process.env.APMM_TEST_PYTHON,
    [
      "-X",
      "utf8",
      "-B",
      path.join(import.meta.dirname, "reference-process-sampler.py"),
      "--pid",
      String(run.runtime.child.pid),
      "--interval-ms",
      "200",
      "--output",
      samplePath,
    ],
    {
      windowsHide: true,
      stdio: ["ignore", "ignore", "pipe"],
      env: {
        ...process.env,
        TEMP: path.join(run.output, "runtime/temp"),
        TMP: path.join(run.output, "runtime/temp"),
      },
      cwd: run.output,
    },
  );
  let samplerErrors = "";
  sampler.stderr.on("data", (bytes) => {
    samplerErrors += bytes;
  });
  samplerExit = new Promise((resolve) => {
    sampler.once("exit", resolve);
    sampler.once("error", (error) => {
      samplerErrors += error;
      resolve();
    });
  });
  run.evidence.sampler = {
    root: "owned-isolated-python-launcher-and-descendants",
    rootPid: run.runtime.child.pid,
    intervalMs: 200,
    startedAt: Date.now(),
  };
  try {
    cdp = await page.context().newCDPSession(page);
  } catch (error) {
    run.evidence.cdpUnavailable = String(error);
  }
  await page.evaluate(`(${installPreviewProbe})(${observeObjectUrls})`);
  const networkEvent = (kind, request) => {
    const url = request.url();
    if (/^http:\/\/(vault|thumb)\.localhost/.test(url))
      requests.push({
        at: Date.now(),
        kind,
        url,
        failure: request.failure()?.errorText || null,
      });
  };
  page.on("request", (request) => networkEvent("request", request));
  page.on("requestfinished", (request) => networkEvent("finished", request));
  page.on("requestfailed", (request) => networkEvent("failed", request));
  const baseline = await measure("overview-baseline");
  assert.equal(baseline.objectUrls.outstanding, 0);
  let originalRecord;
  for (let attempt = 0; attempt < 120; attempt++) {
    const initialSnapshot = await run.runtime.call("workspace_snapshot");
    originalRecord = initialSnapshot.resources.find(
      (row) => row.canonical === fixture.canonical,
    );
    if (
      originalRecord?.originalUrl === fixture.original.path &&
      originalRecord?.originalStatus === "local"
    )
      break;
    await delay(250);
  }
  assert.equal(
    path.resolve(originalRecord?.originalUrl || "").toLowerCase(),
    path.resolve(fixture.original.path).toLowerCase(),
  );
  assert.equal(originalRecord?.originalStatus, "local");
  run.checks.push("官方原图由发行程序完成真实 SHA-256 校验后进入工作区快照");
  for (let round = 0; round < 3; round++) {
    await enterDetail();
    await loadMany(round);
    await compareItems(round);
    await delayedLeave(round);
  }
  const last = await measure("final-overview");
  requireReleasedPreview(samples.at(-2), last);
  requireFinalObjectUrlRelease(baseline, last);
  assert.deepEqual(tree(fixture.game), fixture.beforeGame);
  assert.deepEqual(tree(path.join(run.data, "vault")), fixture.beforeVault);
  assert.deepEqual(
    tree(path.join(run.data, "assets/outimg")),
    fixture.beforeOriginalAssets,
  );
  assert.deepEqual(
    tree(path.join(run.data, "assets/maps")),
    fixture.beforeOriginalMaps,
  );
  const record = (await run.runtime.call("workspace_snapshot")).resources.find(
    (row) => row.canonical === fixture.canonical,
  );
  assert.equal(record.activeHash, fixture.files[0].hash);
  assert.equal(record.files.length, fixture.count);
  run.checks.push(
    "12次候选原图逐项解码及关闭、3次迟到真实请求在离页后放行，均无预览DOM或失效URL重建",
  );
  run.checks.push("隔离Vault、替换目录、应用hash和候选数量保持");
  assert.equal(samplerErrors, "", samplerErrors);
} catch (error) {
  failure = error;
} finally {
  if (sampler && sampler.exitCode === null) sampler.kill();
  if (samplerExit) await samplerExit;
  let memory = [];
  try {
    const parsed = parseProcessSamples(
      existsSync(samplePath) ? readFileSync(samplePath, "utf8") : "",
    );
    memory = parsed.samples;
    run.evidence.samplerTruncatedLastLine = parsed.truncatedLastLine;
    run.evidence.memory = memory.length
      ? summarizeMemory(memory)
      : { unavailable: "未取得进程树样本" };
  } catch (error) {
    failure ||= error;
    run.evidence.memory = { unavailable: String(error) };
  }
  if (!memory.length && !failure) failure = Error("进程树采样缺失");
  run.evidence.boundaries = boundaries;
  run.evidence.fixture = {
    count: fixture.count,
    width: fixture.width,
    height: fixture.height,
    totalPngBytes: fixture.totalPngBytes,
  };
  run.evidence.samples = samples.map(({ events, ...row }) => row);
  run.evidence.lateRequests = lateRequests;
  run.evidence.peaks = {
    decodedRgbaEstimateBytes: Math.max(
      0,
      ...samples.map((row) => row.decodedRgbaEstimateBytes),
    ),
    previewDomImages: Math.max(
      0,
      ...samples.map((row) => row.allPreviewImages.length),
    ),
    objectUrls: Math.max(
      0,
      ...samples.map((row) => row.objectUrls.outstanding),
    ),
    objectUrlBytes: Math.max(
      0,
      ...samples.map((row) => row.objectUrls.outstandingBytes),
    ),
  };
  run.save("protocol-requests.json", requests);
  await cdp?.detach().catch(() => {});
  await run.finish(failure);
}
