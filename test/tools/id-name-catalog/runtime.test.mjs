// 同版证据回归覆盖幂等、手工候选状态保留和版本拒绝。
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { loadSources } from "../../../tools/id-name-catalog/source.mjs";
import { planRuntimeMappings, readConfigs, serializeConfig } from "../../../tools/id-name-catalog/sync-runtime.mjs";

const root = path.resolve(import.meta.dirname, "../../..");
const source = await loadSources(root);
const config = await readConfigs(root);

test("已合入目录可以重复规划且不丢失 candidate 来源边界", () => {
  const planned = planRuntimeMappings(source, config);
  assert.deepEqual(planned.config, config);
  assert.equal(planned.report.addedResourceRows, 0);
  assert.equal(planned.report.updatedResourceRows, 0);
  assert.equal(planned.report.correctedResourceCategories, 0);
  assert.equal(planned.report.unclassifiedReferencedTextures, 0);
  assert.equal(planned.report.sourceValidation.sourceCatalog, "recorded-not-rehashed");
});

test("增补真实道具槽位时保留旧候选路径、启禁、哈希、分组和人工名称", () => {
  const original = structuredClone(config);
  original.resources = original.resources.filter((row) => row.section !== "other_item_icons");
  const row = original.resources.find((row) => row.canonical === "UT_AccountBackground_101_01");
  row.category = "heroes";
  row.entityName = "用户自定义名";
  row.nameKnown = true;
  row.files = [{ hash: "a".repeat(64), path: "heroes/101/account_background/旧候选.png", sourceName: "旧候选" }];
  row.activeHash = "a".repeat(64);
  row.disabled = true;
  const before = structuredClone(row);
  const planned = planRuntimeMappings(source, original);
  const after = planned.config.resources.find((value) => value.key === row.key);
  assert.deepEqual(after, { ...before, category: "cosmetics" });
  assert.equal(planned.report.addedResourceRows, 596);
  assert.deepEqual(planRuntimeMappings(source, planned.config).config, planned.config);
  assert.deepEqual(original.resources.find((value) => value.key === row.key), before);
});

test("跨版来源或混合目录摘要不能参与运行时增补", () => {
  const crossVersion = structuredClone(source);
  crossVersion.sourceIdentity.gameVersion = "3.4.0";
  assert.throws(() => planRuntimeMappings(crossVersion, config), /跨版/);
  const mixedCatalog = structuredClone(source);
  mixedCatalog.resourceEvidence.sourceCatalogSha256 = "b".repeat(64);
  assert.throws(() => planRuntimeMappings(mixedCatalog, config), /摘要/);
});

test("增补名称不扩大数组缩进，已有单行角色条目保持格式", () => {
  assert.equal(serializeConfig([{ key: "dice" }], '[\n  {\n    "key": "dice"\n  }\n]\n'), '[\n  {\n    "key": "dice"\n  }\n]\n');
  assert.equal(serializeConfig({ 101: { cn: "角色" }, 307: { cn: "" } }, '{\n  "101": { "cn": "角色" }\n}\n'), '{\n  "101": { "cn": "角色" },\n  "307": { "cn": "" }\n}\n');
});
