/** 只读复用已校验 APX 缓存，所有安装及还原目标均限定为本轮 B 盘新目录。 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";

export const platforms = [
  "CN_STEAM",
  "INT_STEAM",
  "CN_TAPTAP",
  "CN_BILIBILI",
  "CN_WEGAME",
  "CN_ANDROID",
];
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
export const optional = (entry) =>
  entry.relative_path === "runtime_dependencies.json";
export function inside(root, target) {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  assert.ok(
    relative && !relative.startsWith("..") && !path.isAbsolute(relative),
    `目标越出本轮夹具：${target}`,
  );
  return target;
}
function safeRelative(value) {
  assert.equal(typeof value, "string");
  const parts = value.replaceAll("\\", "/").split("/");
  assert.ok(
    parts.length &&
      parts.every(
        (part) => part && part !== "." && part !== ".." && !part.includes(":"),
      ),
    value,
  );
  return parts.join(path.sep);
}
export function writeInside(root, target, bytes) {
  inside(root, target);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, bytes);
}
export function actualTarget(roots, entry) {
  const relative = safeRelative(entry.target_path || entry.relative_path);
  const isAddressables = relative
    .replaceAll("\\", "/")
    .startsWith("com.unity.addressables/");
  const dataTarget =
    relative.replaceAll("\\", "/").startsWith("Plugins/") || isAddressables;
  const base =
    entry.target_type === "locallow"
      ? isAddressables
        ? roots.data
        : roots.locallow
      : entry.target_type === "game_root"
        ? dataTarget
          ? roots.data
          : roots.root
        : null;
  assert.ok(base, `不支持的清单目标：${entry.target_type}`);
  return inside(base, path.join(base, relative));
}
export function treeHashes(root) {
  const result = {};
  if (!existsSync(root)) return result;
  function visit(dir) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const target = path.join(dir, entry.name);
      assert.ok(!entry.isSymbolicLink(), `夹具不接受链接：${target}`);
      if (entry.isDirectory()) visit(target);
      else result[path.relative(root, target)] = sha(readFileSync(target));
    }
  }
  visit(root);
  return result;
}

/** 先校验全平台当前远端与已有缓存，再复制必需载荷，避免测试期间意外下载未知大资源。 */
export async function createApxFixture(appDir, output, sourceData) {
  assert.ok(
    path.resolve(output).toLowerCase().startsWith("b:\\apmm-next-work\\"),
  );
  inside(output, appDir);
  assert.ok(!path.resolve(sourceData).startsWith(path.resolve(output)));
  const data = path.join(appDir, "data");
  const manifests = {},
    roots = {},
    preflight = [];
  let copyBytes = 0;
  for (const platform of platforms) {
    const repositoryPlatform = platform === "INT_STEAM" ? "CN_STEAM" : platform;
    const url = `https://cnb.cool/erinilis/apx-plugin-releases/-/git/raw/main/${repositoryPlatform}/manifest.json`;
    const response = await fetch(url, { signal: AbortSignal.timeout(20000) });
    assert.ok(response.ok, `${platform} 清单读取失败：HTTP ${response.status}`);
    const manifest = await response.json();
    assert.ok(platform === "INT_STEAM" || manifest.platform === platform);
    assert.ok(
      manifest.version &&
        Array.isArray(manifest.files) &&
        Array.isArray(manifest.restore_files),
    );
    const entries = [
      ["files", manifest.files],
      ["restore", manifest.restore_files],
    ];
    let bytes = 0,
      count = 0;
    for (const [kind, files] of entries)
      for (const entry of files) {
        if (optional(entry)) continue;
        assert.ok(/^[a-f0-9]{64}$/i.test(entry.sha256));
        const relative = safeRelative(entry.relative_path);
        const source = inside(
          sourceData,
          path.join(
            sourceData,
            "cache/apx",
            platform,
            safeRelative(manifest.version),
            kind,
            relative,
          ),
        );
        const content = readFileSync(source);
        assert.equal(content.length, entry.size, source);
        assert.equal(sha(content), entry.sha256, source);
        bytes += content.length;
        count++;
      }
    copyBytes += bytes;
    assert.ok(
      copyBytes < 512 * 1024 * 1024,
      "全平台缓存超过512MiB，需重新评估验收空间",
    );
    manifests[platform] = manifest;
    preflight.push({ platform, url, version: manifest.version, count, bytes });
    const platformRoot = inside(
      output,
      path.join(output, "fixture-games", platform),
    );
    roots[platform] = {
      root: platformRoot,
      data: path.join(platformRoot, "Data"),
      locallow: path.join(platformRoot, "LocalLow"),
    };
  }
  for (const platform of platforms) {
    const manifest = manifests[platform];
    for (const root of Object.values(roots[platform])) {
      inside(output, root);
      mkdirSync(root, { recursive: true });
    }
    mkdirSync(path.join(roots[platform].data, "com.unity.addressables"), {
      recursive: true,
    });
    writeInside(
      output,
      path.join(data, "plugins", platform, "manifest.json"),
      JSON.stringify(manifest),
    );
    writeInside(
      output,
      path.join(data, "cache/apx", platform, manifest.version, "manifest.json"),
      JSON.stringify(manifest),
    );
    for (const [kind, entries] of [
      ["files", manifest.files],
      ["restore", manifest.restore_files],
    ])
      for (const entry of entries) {
        if (optional(entry)) continue;
        const relative = safeRelative(entry.relative_path);
        const source = path.join(
          sourceData,
          "cache/apx",
          platform,
          manifest.version,
          kind,
          relative,
        );
        const destination = inside(
          output,
          path.join(
            data,
            "cache/apx",
            platform,
            manifest.version,
            kind,
            relative,
          ),
        );
        mkdirSync(path.dirname(destination), { recursive: true });
        copyFileSync(source, destination);
        assert.equal(statSync(destination).size, entry.size);
      }
    if (platform !== "CN_ANDROID")
      for (const entry of manifest.files) {
        if (optional(entry)) continue;
        const restore = manifest.restore_files.find(
          (row) =>
            (row.target_path || row.relative_path) ===
            (entry.target_path || entry.relative_path),
        );
        const bytes = restore
          ? readFileSync(
              path.join(
                data,
                "cache/apx",
                platform,
                manifest.version,
                "restore",
                safeRelative(restore.relative_path),
              ),
            )
          : Buffer.from(`original fixture ${platform} ${entry.relative_path}`);
        writeInside(output, actualTarget(roots[platform], entry), bytes);
      }
  }
  const settings = {
    modimgPath: path.join(output, "fixture-modimg"),
    pluginPlatform: "CN_STEAM",
    pluginDirectories: roots,
    updateAutoCheck: false,
    monitorDirectories: false,
    previewDownloadPrompt: false,
  };
  mkdirSync(settings.modimgPath, { recursive: true });
  writeInside(
    output,
    path.join(data, "library.json"),
    JSON.stringify({ version: 1, settings, heroes: {}, monsters: {} }),
  );
  writeInside(output, path.join(data, "migration.json"), "{}");
  return { data, manifests, roots, preflight, copyBytes };
}
