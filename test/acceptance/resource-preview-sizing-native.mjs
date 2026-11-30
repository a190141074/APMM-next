/** 用发行 WebView 及隔离夹具复现米米双图、单图和低分辨率候选的预览尺寸。 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { makePng, sha256 } from "./reference-metrics-helpers.mjs";
import { NativeRun } from "./reference-native-helpers.mjs";
import { verifyResourcePreview } from "./resource-preview-sizing.mjs";

const run = new NativeRun("resource-preview-sizing", false);
const canonical = "UT_Hero_Bust_108_0";
const candidate = canonical + ".png";
const tiny = "64x32.png";
const game = path.join(run.output, "fixture-modimg");
function put(file, bytes) {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, bytes, { flag: "wx" });
}
const original = makePng(1568, 900, 1);
put(path.join(run.data, "assets/outimg", candidate), original);
put(
  path.join(run.data, "assets/maps/fixture.json"),
  JSON.stringify([{ canonical, sha256: sha256(original) }]),
);
const files = [
  [candidate, makePng(2020, 1160, 2)],
  [tiny, makePng(64, 32, 3)],
].map(([sourceName, bytes]) => {
  const relPath = "heroes/108/busts/" + sourceName;
  put(path.join(run.data, "vault", relPath), bytes);
  if (sourceName === candidate) put(path.join(game, candidate), bytes);
  return {
    relPath,
    sourceName,
    ext: ".png",
    hash: sha256(bytes),
    addedAt: 1,
    bytes: bytes.length,
  };
});
put(
  run.libraryPath,
  JSON.stringify({
    version: 1,
    heroes: {
      108: {
        sections: {
          busts: {
            resources: {
              [canonical]: {
                activeHash: files[0].hash,
                disabled: false,
                files,
              },
            },
          },
        },
      },
    },
    monsters: {},
    settings: {
      modimgPath: game,
      updateAutoCheck: false,
      previewDownloadPrompt: false,
      monitorDirectories: false,
    },
  }),
);
put(path.join(run.data, "migration.json"), "{}");
let failure;
try {
  await run.start("runtime");
  const { page, call } = run.runtime;
  let originalStatus;
  for (let attempt = 0; attempt < 100; attempt++) {
    const snapshot = await call("workspace_snapshot");
    originalStatus = snapshot.resources.find(
      (row) => row.canonical === canonical,
    )?.originalStatus;
    if (originalStatus === "local") break;
    await delay(150);
  }
  assert.equal(originalStatus, "local");
  const session = await page.context().newCDPSession(page);
  const resize = async (width, height) => {
    await session.send("Emulation.setDeviceMetricsOverride", {
      width,
      height,
      mobile: false,
      deviceScaleFactor: 1,
    });
    return { mode: "webview-css-viewport" };
  };
  const result = { interactions: {} };
  run.evidence.resourcePreview = result;
  await verifyResourcePreview({
    page,
    resize,
    output: run.output,
    result,
    canonical,
    candidate,
    tiny,
    baseline: false,
  });
  run.checks.push(
    "三种预览在四档 WebView 视口完成等比适配、缩放平移、复位、背景切换及退出",
  );
} catch (error) {
  failure = error;
} finally {
  await run.finish(failure);
}
