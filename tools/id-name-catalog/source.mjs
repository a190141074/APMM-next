// 读取脱敏后的同版官方表与纹理目录证据；缺少原文件时不宣称完成来源认证。
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";

export const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** 读取版本、原表和具名纹理证据，校验保留字节与迁移摘要。 */
export async function loadSources(projectRoot) {
  const directory = path.join(projectRoot, "config/catalog-evidence");
  const read = async (name) => {
    const bytes = await readFile(path.join(directory, name));
    return { bytes, value: JSON.parse(bytes) };
  };
  const identity = await read("identity.json");
  const tables = await read("tables.json");
  const evidence = await read("resource-evidence.json");
  const migration = (await read("migration.json")).value;
  const sourceIdentity = identity.value;
  if (sourceIdentity.schema !== "apmm.id-name-source" || sourceIdentity.version !== 1 ||
      sourceIdentity.gameVersion !== "3.3.0" || sourceIdentity.sourceStatus !== "candidate")
    throw Error("来源身份、版本或 candidate 状态无效。");
  if (sha256(tables.bytes) !== sourceIdentity.tablesSha256 ||
      sha256(tables.bytes) !== migration.files["tables.json"].sha256 ||
      sha256(evidence.bytes) !== migration.files["resource-evidence.json"].sha256 ||
      sha256(identity.bytes) !== migration.migratedIdentitySha256 ||
      sourceIdentity.originalIdentitySha256 !== migration.originalIdentitySha256)
    throw Error("目录证据或原表摘要与迁移身份不一致。");
  if (JSON.stringify(Object.keys(tables.value).sort()) !== JSON.stringify([...sourceIdentity.tableNames].sort()))
    throw Error("原表名单与来源身份不一致。");
  const resourceEvidence = evidence.value;
  const names = resourceEvidence.assets?.map((asset) => asset.name);
  if (resourceEvidence.schema !== "apmm.id-name-resource-evidence" || resourceEvidence.version !== 1 ||
      resourceEvidence.gameVersion !== sourceIdentity.gameVersion ||
      resourceEvidence.sourceCatalogSha256 !== sourceIdentity.sourceCatalog.catalogSha256 ||
      !names || names.some((name) => typeof name !== "string" || !name) ||
      names.length !== resourceEvidence.assetCount || new Set(names).size !== names.length)
    throw Error("纹理目录证据的版本、摘要或完整名称不一致。");
  const schemaPath = path.resolve(projectRoot, sourceIdentity.schemaFile);
  const expectedSchema = path.resolve(projectRoot, "../APMM-plugin-asset-tool/src/apmm_util/resources/ui-config-types-3.3.0.json");
  if (schemaPath !== expectedSchema) throw Error("版本描述必须指向同级独立资产项目。");
  let schema = "file-unavailable";
  try {
    if (sha256(await readFile(schemaPath)) !== sourceIdentity.schemaSha256) throw Error("独立资产项目的版本描述摘要不一致。");
    schema = "sha256-matched";
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  return { projectRoot, tables: tables.value, sourceIdentity, resourceEvidence,
    sourceValidation: { tables: "sha256-matched", resourceEvidence: "sha256-matched",
      sourceCatalog: "recorded-not-rehashed", assembly: "recorded-not-rehashed", schema } };
}

/** 读取官方配置数组，拒绝把不兼容结构当成空表。 */
export function records(table, field = "Infos") {
  const value = table?.[field];
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw Error("官方表字段不是数组：" + field);
  return value;
}

/** 简体文本按真实本地化编号索引，重复编号不得携带不同文本。 */
export function textIndex(table) {
  const result = new Map();
  for (const row of records(table, "Locals")) {
    if (row.id === undefined || row.id === null) throw Error("本地化文本缺少 ID。");
    const id = String(row.id), text = row.simplified ?? "";
    if (typeof text !== "string" || (result.has(id) && result.get(id) !== text)) throw Error("本地化文本类型或编号冲突。");
    result.set(id, text);
  }
  return result;
}

/** 缺少可靠简体字段时返回空值，保留未知名称。 */
export const localized = (index, id) => id === undefined || id === null ? "" : index.get(String(id)) || "";
