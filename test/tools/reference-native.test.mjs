/** 验证原生补验的安全边界和真实Windows锁工具，不启动app，不改产品目录。 */
import assert from "node:assert/strict";
import { after, test } from "node:test";
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  inside,
  requirePartialCommit,
  samePath,
  space,
  tree,
} from "../acceptance/reference-native-helpers.mjs";
import { lockFile } from "../acceptance/reference-native-lock.mjs";

const output = path.join(
  "B:/APMM-next-work/reference-lessons-completion-20261127/native-tool-tests",
  randomUUID(),
);
mkdirSync(output, { recursive: true });
const beforeSpace = space();
test("隔离路径拒绝越界与根本身", () => {
  assert.equal(
    inside(path.join(output, "fixture.png"), output),
    path.join(output, "fixture.png"),
  );
  assert.throws(() => inside(path.resolve(output, "../other"), output));
  assert.throws(() => inside(output, output));
  assert.throws(() => inside("C:/private.png", output));
  assert.equal(
    samePath(
      path.join(output, "a"),
      path.toNamespacedPath(path.join(output, "a")),
    ),
    true,
  );
});
test("强退准入拒绝审查态、未提交、全部完成和错误事件", () => {
  const event = {
    kind: "import-session",
    phase: "between-items",
    status: "running",
  };
  const partial = {
    state: "committing",
    items: [
      { id: "a", selected: true, phase: "completed", result: { ok: true } },
      { id: "b", selected: true, phase: "review", result: null },
    ],
  };
  assert.deepEqual(requirePartialCommit(partial, event), ["a"]);
  assert.throws(() =>
    requirePartialCommit({ ...partial, state: "review" }, event),
  );
  assert.throws(() =>
    requirePartialCommit({ ...partial, items: partial.items.slice(1) }, event),
  );
  assert.throws(() =>
    requirePartialCommit(
      { ...partial, items: partial.items.slice(0, 1) },
      event,
    ),
  );
  assert.throws(() =>
    requirePartialCommit(partial, { ...event, phase: "commit" }),
  );
});
test(
  "共享限制句柄允许读取但拒绝移动，释放后原文件仍在",
  { skip: process.platform !== "win32" },
  async () => {
    const file = path.join(output, "readable-lock.bin");
    writeFileSync(file, "fixture bytes");
    const lock = await lockFile(file, output, true);
    try {
      assert.equal(lock.ready.shareMode, 1);
      assert.equal(readFileSync(file, "utf8"), "fixture bytes");
      assert.throws(() => renameSync(file, file + ".moved"));
    } finally {
      await lock.release();
    }
    assert.equal(readFileSync(file, "utf8"), "fixture bytes");
  },
);
test(
  "独占句柄真实拒绝读取，释放后字节完整",
  { skip: process.platform !== "win32" },
  async () => {
    const file = path.join(output, "exclusive-lock.bin");
    writeFileSync(file, "exclusive fixture");
    const lock = await lockFile(file, output);
    try {
      assert.equal(lock.ready.shareMode, 0);
      assert.throws(() => readFileSync(file));
    } finally {
      await lock.release();
    }
    assert.equal(readFileSync(file, "utf8"), "exclusive fixture");
  },
);
after(() => {
  const report = {
    output,
    beforeSpace,
    afterSpace: space(),
    files: tree(output),
    preserved: true,
    scope: "工具与真实Windows句柄证据，不是发行原生app验收",
  };
  writeFileSync(
    path.join(output, "report.json"),
    JSON.stringify(report, null, 2),
  );
  console.log(JSON.stringify(report));
});
