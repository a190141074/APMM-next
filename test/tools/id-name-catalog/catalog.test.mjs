// 配置回归覆盖新增槽位、跨语言兼容语法和迁移前的稳定身份。
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "../../..");
const read = async (relative) => JSON.parse(await readFile(path.join(root, relative), "utf8"));
const sections = await read("config/sections.json");
const resources = await read("config/resources.json");

test("新增外观、地图和道具槽位都有唯一部位与明确纹理证据", () => {
  assert.ok(sections.length >= 39);
  assert.ok(resources.length >= 3874);
  for (const section of ["dice", "map_platform", "other_item_icons", "account_headshot", "hand_card_alt_art"])
    assert.ok(resources.some((row) => row.section === section), section);
  assert.equal(new Set(resources.map((row) => row.key)).size, resources.length);
  assert.equal(new Set(resources.map((row) => row.canonical)).size, resources.length);
  for (const row of resources.filter((row) => row.runtimeEvidence)) {
    assert.equal(row.runtimeEvidence.sourceStatus, "candidate");
    assert.ok(row.runtimeEvidence.references.length > 0);
    assert.equal(row.runtimeEvidence.resourceType, "UnityEngine.Texture2D");
  }
});

test("全部部位正则采用 Rust 支持的语法并匹配完整资源名", () => {
  for (const section of sections) {
    assert.doesNotMatch(section.regex, /\(\?(?:[=!]|<[=!])/);
    const pattern = new RegExp(section.regex);
    for (const row of resources.filter((resource) => resource.section === section.key))
      assert.ok(pattern.exec(row.canonical)?.[1], row.canonical);
  }
});

test("旧目录身份、分组、预览摘要与配置状态保持不变", async () => {
  const baseline = await read("test/tools/id-name-catalog/fixtures/legacy-identities.json");
  const byKey = new Map(resources.map((row) => [row.key, row]));
  for (const [key, expected] of baseline.records) {
    const row = byKey.get(key);
    assert.ok(row, key);
    const bytes = JSON.stringify(baseline.fields.map((field) => row[field]));
    assert.equal(createHash("sha256").update(bytes).digest("hex"), expected, key);
  }
});

test("怪物显示分类与原角色部位分开，缺少官方文本仍保持未知", () => {
  for (const canonical of ["UT_Hero_Card2_1061", "UT_Hero_ThinCard_1061"]) {
    const row = resources.find((resource) => resource.canonical === canonical);
    assert.equal(row.category, "monsters");
    assert.equal(sections.find((section) => section.key === row.section).category, "heroes");
  }
  assert.equal(resources.find((row) => row.canonical === "UT_AccountBackground_Zhongchou")?.nameKnown, false);
  assert.ok(!resources.some((row) => ["307", "308"].includes(row.entityId)));
});
