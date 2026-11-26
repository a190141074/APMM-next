// 原表和纹理目录的原始字节被修改后，加载器必须在配置写入前拒绝。
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { copyFile, mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { loadSources } from "../../../tools/id-name-catalog/source.mjs";

const root = path.resolve(import.meta.dirname, "../../..");
const work = path.resolve(process.env.APMM_WORK_DIR || "B:/APMM-next-work");

test("原表或纹理证据摘要变化后拒绝加载并保留原配置", async () => {
  const parent = path.join(work, "temp/catalog-evidence-tests");
  await mkdir(parent, { recursive: true });
  const temporary = await mkdtemp(path.join(parent, "source-"));
  const evidence = path.join(temporary, "config/catalog-evidence");
  try {
    await mkdir(evidence, { recursive: true });
    for (const file of ["identity.json", "migration.json", "tables.json", "resource-evidence.json"])
      await copyFile(path.join(root, "config/catalog-evidence", file), path.join(evidence, file));
    for (const file of ["tables.json", "resource-evidence.json"]) {
      const target = path.join(evidence, file);
      const before = await readFile(target);
      await writeFile(target, Buffer.concat([before, Buffer.from(" ")]));
      await assert.rejects(loadSources(temporary), /摘要/);
      await writeFile(target, before);
    }
  } finally {
    // 仅清理本测试新建且已核对位于工作盘测试父目录内的绝对路径。
    const actual = await realpath(temporary);
    const actualParent = await realpath(parent);
    assert.ok(actual.startsWith(actualParent + path.sep));
    await rm(actual, { recursive: true });
  }
});
