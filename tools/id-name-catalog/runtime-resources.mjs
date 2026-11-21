// 把已核验的官方纹理引用合入运行时资源槽位。
import { resolveClaim } from "./runtime-evidence.mjs";

/** 功能：生成来源边界与官方字段引用，不声称原图已导出。入参：上下文和槽位引用。返回：可序列化证据。异常：无。 */
function provenance(context, claim) {
  const asset = context.textures.get(claim.canonical);
  return { gameVersion: context.source.sourceIdentity.gameVersion, sourceStatus: context.source.sourceIdentity.sourceStatus,
    sourceCatalogSha256: context.source.resourceEvidence.sourceCatalogSha256,
    resourceType: asset.resourceType, locationIndex: asset.locationIndex ?? null,
    references: claim.references };
}

/** 功能：根据实际归属和扫描分类确定展示分类。入参：槽位引用。返回：顶层分类键。异常：无。 */
function categoryOfClaim(claim) {
  const kinds = new Set(claim.references.map((reference) => reference.ownerType));
  return claim.section.category === "heroes" && kinds.size === 1 && kinds.has("Monster") ? "monsters" : claim.section.category;
}

/** 功能：为新角色槽位保留官方皮肤与交互索引的展示信息。入参：槽位引用。返回：变体键、标签与顺序。异常：无。 */
function variantOf(claim) {
  if (!new Set(["heroes", "monsters"]).has(claim.section.category) || claim.section.key === "account_background" || claim.section.key === "item_icons") {
    return { variantKey: "shared", variantLabel: "公共资源", variantOrder: 1000 };
  }
  const core = claim.canonical.replace(/_sfw$/, "");
  const match = /_(Max|\d{2})(?:_\d)?$/.exec(core);
  const key = match?.[1] || "base";
  return { variantKey: key, variantLabel: key === "base" ? "原皮" : key === "Max" ? "觉醒" : "皮肤 " + key,
    variantOrder: key === "base" ? 0 : key === "Max" ? 1 : Number(key) + 1 };
}

/** 功能：优先使用唯一官方对象编号，避免把贴图后缀当成配置 ID。入参：槽位引用。返回：唯一官方编号或原始资源编号。异常：无。 */
function entityIdOfClaim(claim) {
  const owners = new Map();
  for (const reference of claim.references) owners.set(reference.ownerType + ":" + reference.ownerId, String(reference.ownerId));
  return owners.size === 1 ? owners.values().next().value : claim.entityId;
}

/** 功能：以完整纹理名创建尚未导出的真实资源槽位。入参：上下文和槽位引用。返回：运行时资源记录。异常：无。 */
function newResource(context, claim) {
  const resolved = resolveClaim(claim);
  const name = claim.canonical;
  const section = claim.section;
  const key = section.key + "/" + name;
  const aliases = [...new Set(claim.references.flatMap((ref) => [ref.ownerId, ref.cardId === undefined ? "" : String(ref.cardId)]).filter(Boolean))];
  if (resolved.nameKnown) aliases.unshift(resolved.name);
  return { key, category: categoryOfClaim(claim), entityId: entityIdOfClaim(claim),
    entityName: resolved.nameKnown ? resolved.name : "未收录名称 · " + claim.entityId, nameKnown: resolved.nameKnown,
    aliases, section: section.key, sectionLabel: section.label, resourceLabel: section.label,
    canonical: name, fullName: name, applicationSlot: name,
    groupKey: section.category === "lands" ? "land:" + claim.entityId : key,
    ...variantOf(claim), originalUrl: null, originalStatus: "not-extracted", files: [], activeHash: null, disabled: false,
    runtimeEvidence: provenance(context, claim) };
}

/** 功能：只修改可证明的名称和分类并追加新槽位，保留既有身份和状态。入参：上下文、资源记录数组。返回：新增与变更计数。异常：资源键或应用槽位身份冲突时抛出异常。 */
export function patchRuntimeResources(context, resources) {
  const keys = new Set();
  const byCanonical = new Map();
  for (const row of resources) {
    if (keys.has(row.key)) throw new Error("运行时资源键重复：" + row.key);
    keys.add(row.key);
    const rows = byCanonical.get(row.canonical) || [];
    rows.push(row);
    byCanonical.set(row.canonical, rows);
  }
  let updatedResourceRows = 0;
  let correctedResourceCategories = 0;
  let addedResourceRows = 0;
  let sharedUnknownResourceRows = 0;
  const additions = [];
  for (const claim of context.claims.values()) {
    const resolved = resolveClaim(claim);
    const existing = byCanonical.get(claim.canonical);
    if (!existing) {
      const row = newResource(context, claim);
      if (keys.has(row.key)) throw new Error("新增资源键与已有槽位冲突：" + row.key);
      keys.add(row.key);
      additions.push(row);
      addedResourceRows += 1;
      if (resolved.shared) sharedUnknownResourceRows += 1;
      continue;
    }
    for (const row of existing) {
      // 完整纹理名是身份边界，既有分组、应用槽位和 Mod 状态不得重建。
      const category = row.section === claim.section.key ? categoryOfClaim(claim) : context.definitions.get(row.section)?.category;
      if (category && row.category !== category) { row.category = category; correctedResourceCategories += 1; }
      if (!row.nameKnown && resolved.nameKnown) {
        row.entityName = resolved.name;
        row.nameKnown = true;
        row.runtimeEvidence = provenance(context, claim);
        updatedResourceRows += 1;
      }
      if (!row.nameKnown && resolved.shared) sharedUnknownResourceRows += 1;
    }
  }
  for (const row of resources) {
    const definition = context.definitions.get(row.section);
    if (definition?.key === "account_background" && row.category !== definition.category) {
      row.category = definition.category;
      correctedResourceCategories += 1;
    }
  }
  additions.sort((left, right) => left.key < right.key ? -1 : left.key > right.key ? 1 : 0);
  resources.push(...additions);
  return { updatedResourceRows, correctedResourceCategories, addedResourceRows, sharedUnknownResourceRows };
}
