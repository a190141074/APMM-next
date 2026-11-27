// 范围原生验收的只读输入校验、路径边界和 PNG 证明；创建日期：2026-11-28。
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  readFileSync,
  readdirSync,
  statfsSync,
} from "node:fs";
import path from "node:path";
import { inflateSync } from "node:zlib";

const root = path.resolve(import.meta.dirname, "../..");
const pluginRoot = path.resolve(root, "../APMM-plugin-asset-tool");
const required = (key) => {
  assert.ok(process.env[key], "缺少 " + key);
  return path.resolve(process.env[key]);
};
const json = (file) => JSON.parse(readFileSync(file, "utf8"));
const hash = (file) =>
  createHash("sha256").update(readFileSync(file)).digest("hex");
const same = (a, b) =>
  path.toNamespacedPath(path.resolve(a)).toLowerCase() ===
  path.toNamespacedPath(path.resolve(b)).toLowerCase();
function within(file, base) {
  const target = path.toNamespacedPath(path.resolve(file));
  const relative = path.relative(
    path.toNamespacedPath(path.resolve(base)),
    target,
  );
  assert.ok(
    relative &&
      relative !== ".." &&
      !relative.startsWith(".." + path.sep) &&
      !path.isAbsolute(relative),
    "路径越界：" + file,
  );
  return path.resolve(file);
}
const work = within(required("APMM_WORK_DIR"), "B:/APMM-next-work");
const game = required("APMM_ASSET_GAME");
const modimg = path.join(game, "modimg");
assert.ok(
  existsSync(modimg) && lstatSync(modimg).isDirectory(),
  "真实 modimg 必须已存在；验收不得创建游戏目录",
);
for (const key of [
  "APMM_BUILD_REPORT",
  "APMM_PLUGIN_BUILD_REPORT",
  "APMM_BACKGROUND_LAUNCHER",
  "APMM_TEST_PYTHON",
])
  assert.ok(existsSync(required(key)), "文件不存在：" + key);
const build = json(required("APMM_BUILD_REPORT"));
const plugin = json(required("APMM_PLUGIN_BUILD_REPORT"));
assert.ok(
  !existsSync(path.join(build.payload, "data")),
  "正式 payload 不得携带旧 data",
);
assert.equal(
  plugin.version,
  readFileSync(path.join(pluginRoot, "VERSION"), "utf8").trim(),
);
assert.ok(
  same(plugin.sourceRoot, pluginRoot) && same(plugin.desktopRoot, root),
);
assert.equal(hash(plugin.zip), plugin.sha256);
assert.equal(lstatSync(plugin.zip).size, plugin.bytes);
assert.equal(
  hash(path.join(root, "config/sections.json")),
  plugin.definitionsSha256,
);
assert.equal(
  hash(path.join(root, "config/auxiliary.json")),
  plugin.trustConfigSha256,
);
assert.ok(plugin.inputs?.length, "插件报告必须包含当前源码输入");
for (const input of plugin.inputs) {
  const file = path.resolve(pluginRoot, input.path);
  assert.ok(
    file.startsWith(pluginRoot + path.sep) || file.startsWith(root + path.sep),
  );
  assert.equal(hash(file), input.sha256, "插件源码已变化：" + input.path);
}
assert.equal(
  createHash("sha256").update(JSON.stringify(plugin.inputs)).digest("hex"),
  plugin.inputsSha256,
);
const reference = within(
  path.resolve(
    process.env.APMM_ASSET_SCOPE_REFERENCE ||
      "B:/APMM-next-work/asset-tools-integration-20261127/real-character-scope-1",
  ),
  "B:/APMM-next-work",
);
const referenceIndex = path.join(reference, "workbench/index.json");
const baselineHash = hash(referenceIndex),
  baseline = json(referenceIndex);
const expected = baseline.resources.filter(
  (row) =>
    row.category === "heroes" &&
    row.section === "card" &&
    row.entityId === "101",
);
assert.equal(expected.length, 5, "基准必须是角色101大立绘五项");
assert.ok(expected.every((row) => row.status === "ready"));
const query101 = { category: "heroes", sections: ["card"], entityIds: ["101"] };
const query102 = { category: "heroes", sections: ["card"], entityIds: ["102"] };

function files(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(directory, entry.name);
    assert.ok(!lstatSync(file).isSymbolicLink(), "验收目录不得含重解析链接");
    return entry.isDirectory() ? files(file) : [file];
  });
}
function space() {
  return Object.fromEntries(
    ["B:/", "C:/"].map((drive) => {
      const value = statfsSync(drive);
      return [drive, value.bavail * value.bsize];
    }),
  );
}
/** 检查真实 PNG 的 RGBA8 头、完整扫描行及尺寸，不安装额外图像依赖。 */
function rgba(file) {
  const bytes = readFileSync(file),
    idat = [];
  assert.deepEqual(
    bytes.subarray(0, 8),
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  );
  assert.equal(bytes.toString("ascii", 12, 16), "IHDR");
  const width = bytes.readUInt32BE(16),
    height = bytes.readUInt32BE(20);
  assert.ok(width > 0 && height > 0 && width <= 16384 && height <= 16384);
  assert.equal(bytes[24], 8);
  assert.equal(bytes[25], 6, "必须为 RGBA");
  assert.equal(bytes[26], 0);
  assert.equal(bytes[27], 0);
  assert.equal(bytes[28], 0);
  let ended = false;
  for (let at = 8; at < bytes.length; ) {
    const length = bytes.readUInt32BE(at),
      end = at + 12 + length;
    assert.ok(end <= bytes.length, "PNG 块截断");
    const kind = bytes.toString("ascii", at + 4, at + 8);
    if (kind === "IDAT") idat.push(bytes.subarray(at + 8, at + 8 + length));
    if (kind === "IEND") {
      assert.equal(end, bytes.length);
      ended = true;
    }
    at = end;
  }
  assert.ok(ended && idat.length);
  const stride = width * 4 + 1,
    raw = inflateSync(Buffer.concat(idat), {
      maxOutputLength: stride * height,
    });
  assert.equal(raw.length, stride * height);
  for (let y = 0; y < height; y++) assert.ok(raw[y * stride] <= 4);
  return { width, height, mode: "RGBA", sha256: hash(file) };
}
const expectedFiles = expected.map((row) => {
  const info = rgba(within(path.resolve(reference, row.imagePath), reference));
  assert.equal(info.sha256, row.sha256);
  assert.deepEqual([info.width, info.height], [row.width, row.height]);
  return { id: row.id, name: row.name, ...info };
});
export {
  required,
  hash,
  same,
  within,
  work,
  game,
  modimg,
  build,
  plugin,
  reference,
  referenceIndex,
  baselineHash,
  baseline,
  expectedFiles,
  query101,
  query102,
  files,
  space,
  rgba,
};
