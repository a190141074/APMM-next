// 固定夹具、摘要和统计口径由验收复用，所有产物限制在 B 盘隔离目录。
// 修改记录：2026-11-27，在启动器首个完整行到达时固定耗时。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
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
import { deflateSync } from "node:zlib";
import { createInterface } from "node:readline";

/** 在启动器 stdout 首个完整行到达时取样，后续 WebView 等待不计入该指标。 */
export function waitForLauncherLine(launcher, launchStartedAt, now = Date.now) {
  return new Promise((resolve, reject) => {
    const lines = createInterface({ input: launcher.stdout });
    const cleanup = () => {
      lines.close();
      launcher.off("error", fail);
      launcher.off("exit", exited);
    };
    const fail = (error) => {
      cleanup();
      reject(error);
    };
    const exited = (code) => fail(new Error(`独立桌面启动失败：${code}`));
    lines.once("line", (line) => {
      const launchToLauncherLineMs = now() - launchStartedAt;
      cleanup();
      try {
        resolve({ native: JSON.parse(line), launchToLauncherLineMs });
      } catch (error) {
        reject(error);
      }
    });
    launcher.once("error", fail);
    launcher.once("exit", exited);
  });
}

export const sha256 = (value) =>
  createHash("sha256").update(value).digest("hex");
export const jsonBytes = (value) =>
  Buffer.byteLength(JSON.stringify(value), "utf8");

/** 只读记录卷余量和证据树大小；遇到链接/junction 时不跟随目标。 */
export function measureStorage(volumeRoot, treeRoot) {
  const volume = statfsSync(volumeRoot);
  let treeBytes = 0;
  const visit = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      const info = lstatSync(full);
      if (info.isSymbolicLink()) continue;
      if (info.isDirectory()) visit(full);
      else if (info.isFile()) treeBytes += info.size;
    }
  };
  if (treeRoot && existsSync(treeRoot)) visit(treeRoot);
  return {
    availableBytes: volume.bavail * volume.bsize,
    totalBytes: volume.blocks * volume.bsize,
    treeBytes,
  };
}

export function summarize(values) {
  assert.ok(values.every(Number.isFinite), "统计样本必须是有限数字");
  const sorted = [...values].sort((a, b) => a - b);
  const rank = (q) =>
    sorted.length ? sorted[Math.ceil(sorted.length * q) - 1] : null;
  return {
    count: sorted.length,
    min: sorted[0] ?? null,
    p50: rank(0.5),
    p95: rank(0.95),
    max: sorted.at(-1) ?? null,
  };
}

export function summarizeMemory(samples) {
  assert.ok(samples.length, "缺少 Windows 进程内存样本");
  const working = samples.map((row) =>
    row.processes.reduce((n, p) => n + p.workingSetBytes, 0),
  );
  const privateBytes = samples.map((row) =>
    row.processes.reduce((n, p) => n + p.privateBytes, 0),
  );
  const peak = Math.max(...working);
  const peakSample = samples[working.indexOf(peak)];
  return {
    samples: samples.length,
    rootHistoricalPeakWorkingSetBytes: Math.max(
      ...samples.map((row) => row.root?.peakWorkingSetBytes ?? 0),
    ),
    sampledTreePeakWorkingSetBytes: peak,
    sampledTreePeakPrivateBytes: Math.max(...privateBytes),
    peakWorkingSetEpochMs: peakSample.epochMs,
    peakWorkingSetSampleWindowMs: peakSample.sampleWindowMs ?? null,
    maxSampleWindowMs: Math.max(
      ...samples.map((row) => row.sampleWindowMs ?? 0),
    ),
    maxSampledProcessCount: Math.max(
      ...samples.map((row) => row.processes.length),
    ),
    maxDiscoveredProcessCount: Math.max(
      ...samples.map(
        (row) => row.discoveredProcessCount ?? row.processes.length,
      ),
    ),
    maxUnreadableProcessCount: Math.max(
      ...samples.map((row) => row.unreadablePids?.length ?? 0),
    ),
  };
}

export function assertWorkPath(value) {
  const resolved = path.win32.resolve(value);
  assert.ok(
    resolved.toLowerCase().startsWith("b:\\apmm-next-work\\"),
    "只能写入 B 盘 APMM-next-work 隔离目录",
  );
  return path.resolve(value);
}

function chunk(type, bytes) {
  const name = Buffer.from(type);
  const input = Buffer.concat([name, bytes]);
  let crc = 0xffffffff;
  for (const byte of input) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++)
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  const size = Buffer.alloc(4),
    check = Buffer.alloc(4);
  size.writeUInt32BE(bytes.length);
  check.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
  return Buffer.concat([size, input, check]);
}

/** 生成不依赖 Pillow 的确定性 RGBA PNG；图片只用于已标注的合成规模夹具。 */
export function makePng(width, height, seed) {
  assert.ok(
    Number.isInteger(width) &&
      Number.isInteger(height) &&
      width > 0 &&
      height > 0 &&
      width <= 4096 &&
      height <= 4096,
    "图片尺寸无效",
  );
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const at = y * (width * 4 + 1) + x * 4 + 1;
      raw[at] = (x + seed * 17) % 256;
      raw[at + 1] = (y + seed * 31) % 256;
      raw[at + 2] = (x + y + seed * 47) % 256;
      raw[at + 3] = 255;
    }
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

/** 只在空白的专属夹具路径创建游戏文件，不读取玩家库或真实游戏。 */
export function prepareFixture(root, resources, options = {}) {
  assertWorkPath(root);
  const { count = 128, width = 512, height = 512 } = options;
  const game = path.join(root, "game/modimg");
  assert.ok(!existsSync(game), "夹具游戏目录已存在，拒绝覆盖");
  assert.ok(
    Number.isInteger(count) && count > 0 && count <= 4096,
    "资源数量无效",
  );
  const unique = [
    ...new Map(resources.map((row) => [row.canonical, row])).values(),
  ].filter((row) => /^[A-Za-z0-9_-]+$/.test(row.canonical));
  assert.ok(unique.length >= count, "可用 canonical 资源不足");
  mkdirSync(game, { recursive: true });
  const images = unique.slice(0, count).map((row, i) => {
    const bytes = makePng(width, height, i + 1);
    writeFileSync(path.join(game, `${row.canonical}.png`), bytes, {
      flag: "wx",
    });
    return {
      canonical: row.canonical,
      width,
      height,
      bytes: bytes.length,
      sha256: sha256(bytes),
    };
  });
  const fixture = {
    schema: 1,
    kind: "deterministic-synthetic-rgba-png",
    count,
    width,
    height,
    totalPngBytes: images.reduce((n, row) => n + row.bytes, 0),
    images,
  };
  fixture.sha256 = sha256(JSON.stringify(fixture));
  writeFileSync(
    path.join(root, "fixture.json"),
    JSON.stringify(fixture, null, 2),
    { flag: "wx" },
  );
  return fixture;
}

/** 验证发行副本和全部构建输入，防止旧包或混合源码被记为本轮实测。 */
export function validateBuild(build, sourceRoot, expectedVersion) {
  assert.equal(
    build.version,
    expectedVersion,
    "原生验收构建版本必须匹配当前 VERSION",
  );
  assertWorkPath(build.payload);
  assertWorkPath(build.zip);
  assert.ok(
    build.files?.length && build.sourceInputs?.length,
    "构建报告必须包含载荷及输入摘要",
  );
  const manifest = JSON.parse(
    readFileSync(path.join(build.payload, "release-manifest.json"), "utf8"),
  );
  assert.equal(manifest.version, expectedVersion, "发行清单版本与构建报告不符");
  assert.deepEqual(
    manifest.files.map(({ path: filePath, bytes, sha256: digest }) => ({
      path: filePath,
      bytes,
      sha256: digest,
    })),
    build.files.map(({ path: filePath, bytes, sha256: digest }) => ({
      path: filePath,
      bytes,
      sha256: digest,
    })),
    "发行清单内容与构建报告不符",
  );
  const archive = readFileSync(build.zip);
  assert.equal(
    sha256(archive),
    build.sha256,
    "便携 ZIP 摘要与本轮构建报告不符",
  );
  if (build.bytes !== undefined)
    assert.equal(
      archive.length,
      build.bytes,
      "便携 ZIP 长度与本轮构建报告不符",
    );
  for (const [base, rows] of [
    [build.payload, build.files],
    [sourceRoot, build.sourceInputs],
  ])
    for (const file of rows) {
      const full = path.resolve(base, file.path);
      assert.ok(
        full.startsWith(path.resolve(base) + path.sep),
        "摘要条目必须位于对应根目录内",
      );
      const bytes = readFileSync(full);
      assert.equal(sha256(bytes), file.sha256, `构建摘要不匹配：${file.path}`);
      if (file.bytes !== undefined)
        assert.equal(bytes.length, file.bytes, `载荷长度不匹配：${file.path}`);
    }
}
