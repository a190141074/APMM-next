/** 只读复制真实资源到本轮 B 盘；文件摘要在测量前后复核，永不写入源路径。 */
import assert from "node:assert/strict";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  statfsSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { digest } from "./browser-comments-native-runtime.mjs";

export function inventory(root) {
  const files = [];
  function visit(directory) {
    assert.ok(
      !lstatSync(directory).isSymbolicLink(),
      "拒绝重解析目录：" + directory,
    );
    for (const entry of readdirSync(directory, { withFileTypes: true }).sort(
      (a, b) => a.name.localeCompare(b.name),
    )) {
      const file = path.join(directory, entry.name);
      const meta = lstatSync(file);
      assert.ok(!meta.isSymbolicLink(), "拒绝复制符号链接：" + file);
      if (meta.isDirectory()) visit(file);
      else if (meta.isFile()) {
        const row = {
          path: path.relative(root, file).replaceAll("\\", "/"),
          bytes: meta.size,
          sha256: digest(file),
        };
        if (/\.png(?:\.disabled)?$/i.test(file)) {
          const bytes = readFileSync(file);
          if (
            bytes.length > 24 &&
            bytes
              .subarray(0, 8)
              .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
          )
            Object.assign(row, {
              width: bytes.readUInt32BE(16),
              height: bytes.readUInt32BE(20),
            });
        }
        files.push(row);
      }
    }
  }
  visit(root);
  return {
    root,
    files,
    bytes: files.reduce((sum, file) => sum + file.bytes, 0),
  };
}
function copyInventory(source, destination) {
  assert.ok(!existsSync(destination), "复制目标已存在");
  mkdirSync(destination, { recursive: true });
  for (const file of source.files) {
    const target = path.join(destination, file.path);
    mkdirSync(path.dirname(target), { recursive: true });
    copyFileSync(path.join(source.root, file.path), target);
    assert.equal(digest(target), file.sha256, file.path);
  }
}
export function cloneRealLibrary(appDir, output) {
  const sourceData = path.resolve(
    process.env.APMM_SCALE_SOURCE_DATA || "D:/MOD/APMM-next/APMM-next/data",
  );
  const libraryPath = path.join(sourceData, "library.json");
  const libraryHash = digest(libraryPath);
  const library = JSON.parse(readFileSync(libraryPath, "utf8"));
  const sourceGame = path.resolve(library.settings.modimgPath);
  assert.ok(library.settings.modimgPath && existsSync(sourceGame));
  assert.ok(!sourceData.toLowerCase().startsWith(output.toLowerCase()));
  const before = {
    library: { path: libraryPath, sha256: libraryHash },
    vault: inventory(path.join(sourceData, "vault")),
    game: inventory(sourceGame),
  };
  const required = before.vault.bytes + before.game.bytes;
  const free = statfsSync(output, { bigint: true });
  assert.ok(
    free.bavail * free.bsize > BigInt(required) + 2n * 1024n * 1024n * 1024n,
    "B盘可用空间不足复制及独立WebView",
  );
  assert.ok(
    before.vault.files.length > 128 && before.game.files.length > 1,
    "规模验收必须使用真实多部位库",
  );
  const data = path.join(appDir, "data"),
    game = path.join(output, "real-modimg-copy");
  mkdirSync(data, { recursive: true });
  copyInventory(before.vault, path.join(data, "vault"));
  copyInventory(before.game, game);
  library.settings = {
    ...library.settings,
    modimgPath: game,
    assetRoot: "",
    outimgPath: "",
    pluginDirectories: {},
    pluginRootDir: path.join(output, "apx-root"),
    pluginDataDir: path.join(output, "apx-data"),
    pluginLocallowDir: path.join(output, "apx-locallow"),
    updateAutoCheck: false,
    monitorDirectories: false,
    previewDownloadPrompt: false,
    authorMode: false,
  };
  // 只改变副本的外部入口；游戏、库候选和既有预设保留真实内容。
  writeFileSync(path.join(data, "library.json"), JSON.stringify(library));
  writeFileSync(path.join(data, "migration.json"), "{}");
  writeFileSync(
    path.join(output, "source-inventory.json"),
    JSON.stringify(before, null, 2),
  );
  let expectedGameFiles = before.game.files;
  let conflictResolution = null;
  async function quarantineGameConflicts(call, snapshot) {
    assert.equal(process.env.APMM_SCALE_RESOLVE_CONFLICTS, "1");
    assert.deepEqual(
      inventory(game).files,
      before.game.files,
      "调整前游戏副本必须逐项匹配真实源快照",
    );
    const images = before.game.files.filter((row) =>
      /\.png(?:\.disabled)?$/i.test(row.path),
    );
    // 由同一发行副本的生产解析器决定槽位，禁用后缀只用于调用名称解析。
    const matches = await call("images_match_drop", {
      paths: images.map((row) =>
        path.join(game, row.path).replace(/\.disabled$/i, ""),
      ),
    });
    const groups = new Map();
    for (let index = 0; index < matches.length; index++) {
      const canonical = matches[index].target?.canonical;
      if (!canonical) continue;
      const group = groups.get(canonical) || [];
      group.push(images[index]);
      groups.set(canonical, group);
    }
    const moved = [],
      decisions = [];
    const quarantine = path.join(output, "conflict-quarantine");
    for (const [canonical, rows] of groups) {
      if (rows.length < 2) continue;
      const activeHash = snapshot.resources.find(
        (row) => row.canonical === canonical,
      )?.activeHash;
      rows.sort(
        (a, b) =>
          Number(/\.disabled$/i.test(a.path)) -
            Number(/\.disabled$/i.test(b.path)) ||
          (a.path < b.path ? -1 : a.path > b.path ? 1 : 0),
      );
      const keep = rows.find((row) => row.sha256 === activeHash) || rows[0];
      decisions.push({
        canonical,
        activeHash: activeHash || null,
        keep: keep.path,
        rule:
          keep.sha256 === activeHash
            ? "优先保留当前库activeHash"
            : "无activeHash匹配，优先启用文件后按相对路径Unicode稳定顺序保留首项",
        files: rows,
      });
      for (const row of rows.filter((row) => row !== keep)) {
        const source = path.join(game, row.path),
          destination = path.join(quarantine, row.path);
        assert.ok(!existsSync(destination));
        mkdirSync(path.dirname(destination), { recursive: true });
        renameSync(source, destination);
        assert.equal(digest(destination), row.sha256);
        moved.push({ source, destination, ...row });
      }
    }
    const movedPaths = new Set(moved.map((row) => row.path));
    expectedGameFiles = before.game.files.filter(
      (row) => !movedPaths.has(row.path),
    );
    assert.deepEqual(inventory(game).files, expectedGameFiles);
    conflictResolution = {
      description:
        "真实库与原尺寸图片，B盘副本内消除生产解析器确认的实际游戏冲突；源目录和完整Vault不变",
      beforeFiles: before.game.files.length,
      afterFiles: expectedGameFiles.length,
      quarantine,
      moved,
      decisions,
    };
    writeFileSync(
      path.join(output, "conflict-resolution.json"),
      JSON.stringify(conflictResolution, null, 2),
    );
    return conflictResolution;
  }
  function assertSourcesUnchanged() {
    assert.equal(digest(libraryPath), libraryHash, "源library.json发生变化");
    for (const root of [before.vault, before.game]) {
      const after = inventory(root.root);
      assert.deepEqual(after, root, "真实源目录发生变化：" + root.root);
    }
  }
  function assertGameCopyUnchanged() {
    assert.deepEqual(
      inventory(game).files,
      expectedGameFiles,
      "隔离Mod目录被预设创建改写",
    );
    if (conflictResolution) {
      const original = new Map(before.game.files.map((row) => [row.path, row]));
      for (const moved of conflictResolution.moved) {
        assert.equal(
          digest(moved.destination),
          original.get(moved.path).sha256,
          "隔离保管的冲突图片必须仍完整保留",
        );
        assert.equal(
          lstatSync(moved.destination).size,
          original.get(moved.path).bytes,
        );
      }
      assert.equal(
        expectedGameFiles.length + conflictResolution.moved.length,
        before.game.files.length,
      );
    }
  }
  return {
    data,
    game,
    before,
    assertSourcesUnchanged,
    assertGameCopyUnchanged,
    quarantineGameConflicts,
    conflictResolution: () => conflictResolution,
    summary: {
      vaultFiles: before.vault.files.length,
      vaultBytes: before.vault.bytes,
      gameFiles: before.game.files.length,
      gameBytes: before.game.bytes,
      fullSizePng: before.vault.files.filter(
        (row) => row.width > 2 && row.height > 2,
      ).length,
      widthRange: [
        Math.min(
          ...before.vault.files
            .filter((row) => row.width)
            .map((row) => row.width),
        ),
        Math.max(
          ...before.vault.files
            .filter((row) => row.width)
            .map((row) => row.width),
        ),
      ],
      copiedBytes: required,
    },
  };
}
