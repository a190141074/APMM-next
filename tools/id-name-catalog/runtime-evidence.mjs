// 验证运行时同步来源并将官方纹理证据索引为真实槽位。
import { localized, textIndex } from "./source.mjs";

/** 功能：核验来源、版本与目录摘要并创建同步上下文。入参：来源对象、分类定义。返回：纹理索引与引用容器。异常：来源不完整、跨版或重复分类时抛出异常。 */
export function runtimeContext(source, sections) {
  const identity = source.sourceIdentity;
  const evidence = source.resourceEvidence;
  if (!identity || !evidence || evidence.schema !== "apmm.id-name-resource-evidence" || evidence.version !== 1) {
    throw new Error("运行时槽位同步需要完整来源身份和纹理目录证据。");
  }
  if (identity.gameVersion !== "3.3.0" || evidence.gameVersion !== identity.gameVersion ||
      !identity.sourceCatalog?.catalogSha256 ||
      evidence.sourceCatalogSha256 !== identity.sourceCatalog.catalogSha256 || !identity.sourceStatus) {
    throw new Error("运行时同步拒绝跨版、缺少状态或目录摘要不一致的证据。");
  }
  if (!Array.isArray(evidence.assets) || !Array.isArray(sections)) throw new Error("纹理证据或分类定义格式无效。");
  const definitions = new Map();
  const patterns = sections.map((section) => {
    if (definitions.has(section.key)) throw new Error("分类键重复：" + section.key);
    definitions.set(section.key, section);
    return { section, regex: new RegExp(section.regex) };
  });
  const textures = new Map();
  for (const asset of evidence.assets) {
    if (asset.resourceType !== "UnityEngine.Texture2D") continue;
    if (textures.has(asset.name)) throw new Error("纹理证据名称重复：" + asset.name);
    textures.set(asset.name, asset);
  }
  return { source, definitions, patterns, textures, claims: new Map(), text: new Map(), missing: new Set(), unclassified: new Set() };
}

/** 功能：读取指定官方文本编号。入参：同步上下文、文本表名和编号。返回：中文或空字符串。异常：文本表结构冲突时抛出异常。 */
export function officialText(context, table, id) {
  if (!context.text.has(table)) context.text.set(table, textIndex(context.source.tables[table]));
  return localized(context.text.get(table), id);
}

/** 功能：按真实资源名称匹配已有扫描分类。入参：同步上下文、完整资源名。返回：分类与资源标识或空值。异常：无。 */
export function runtimeSection(context, name) {
  for (const { section, regex } of context.patterns) {
    const match = regex.exec(name);
    if (match?.[1]) return { section, entityId: match[1] };
  }
  return null;
}

/** 功能：仅为官方明确引用且命中纹理目录的名称汇总证据。入参：上下文、资源名称和引用信息。返回：无。异常：同名纹理进入不同分类时抛出异常。 */
export function claimTexture(context, name, reference) {
  if (typeof name !== "string" || !/^(UT_|cursor_)/.test(name)) return;
  if (!context.textures.has(name)) { context.missing.add(name); return; }
  const match = runtimeSection(context, name);
  if (!match) { context.unclassified.add(name); return; }
  const claim = context.claims.get(name) || { canonical: name, ...match, references: [] };
  if (claim.section.key !== match.section.key) throw new Error("相同纹理的槽位分类冲突：" + name);
  const ref = { ...reference, ownerId: String(reference.ownerId), rowId: String(reference.rowId) };
  if (!claim.references.some((existing) => JSON.stringify(existing) === JSON.stringify(ref))) claim.references.push(ref);
  context.claims.set(name, claim);
}

/** 功能：只在全部引用归属于同一对象且中文一致时确认名称。入参：完整槽位引用。返回：名称、已知状态和共享标识。异常：无。 */
export function resolveClaim(claim) {
  const refs = claim.references;
  const owners = new Set(refs.map((ref) => ref.ownerType + ":" + ref.ownerId));
  const names = new Set(refs.map((ref) => ref.name).filter(Boolean));
  const known = owners.size === 1 && names.size === 1 && refs.every((ref) => Boolean(ref.name));
  return { name: known ? [...names][0] : "", nameKnown: known, shared: owners.size > 1 };
}
