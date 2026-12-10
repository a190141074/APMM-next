// Modified by OpenAI - 2026-12-10
// 公共目录生成器固定种子身份和已核验来源，未知素材仅登记来源。
import fs from "node:fs";
import path from "node:path";
import { sha256 } from "./encoding.mjs";
export { sha256, jsonBytes } from "./encoding.mjs";
import { readVerifiedSources } from "./sources.mjs";
import { appendProfessional, validateProfessional } from "./professional.mjs";

const token = (text) =>
  typeof text === "string" && /^[A-Za-z0-9_-]{1,256}$/.test(text);
const digest = (text) =>
  typeof text === "string" && /^[a-fA-F0-9]{64}$/.test(text);
const resourceFields = [
  "key",
  "category",
  "entityId",
  "entityName",
  "nameKnown",
  "aliases",
  "section",
  "sectionLabel",
  "resourceLabel",
  "variantKey",
  "variantLabel",
  "variantOrder",
  "canonical",
  "groupKey",
  "fullName",
  "applicationSlot",
  "originalUrl",
  "originalStatus",
  "files",
  "activeHash",
  "disabled",
];

/** 公共资料拒绝玩家状态和机器路径，不能依靠字段投影把危险内容静默洗掉。 */
export function assertPublic(value, depth = 0) {
  if (depth > 12) throw new Error("公共资料嵌套过深");
  if (typeof value === "string") {
    if (
      value.length > 4096 ||
      /^[A-Za-z]:[\\/]|^\\\\|^\/(?:Users|home|tmp|var|mnt)\//.test(value)
    )
      throw new Error("公共资料包含本地路径或超长文本");
  } else if (Array.isArray(value)) {
    if (value.length > 100000) throw new Error("公共资料数量越界");
    value.forEach((row) => assertPublic(row, depth + 1));
  } else if (value && typeof value === "object") {
    for (const [key, row] of Object.entries(value)) {
      if (["script", "code", "command", "executable", "path"].includes(key))
        throw new Error("公共资料包含脚本或本地路径");
      if (
        [
          "files",
          "activeHash",
          "originalUrl",
          "outimgPath",
          "disabled",
        ].includes(key) &&
        row !== null &&
        row !== false &&
        !(Array.isArray(row) && row.length === 0)
      )
        throw new Error("公共资料包含用户状态");
      assertPublic(row, depth + 1);
    }
  }
}

function readSeed(configDir) {
  const files = [
    "sections",
    "resources",
    "manifest",
    "heroes",
    "monsters",
    "card_names",
    "matching-rules",
  ];
  const raw = {},
    hashes = {};
  for (const name of files) {
    const bytes = fs.readFileSync(path.join(configDir, name + ".json"));
    hashes[name] = sha256(bytes);
    raw[name] = JSON.parse(bytes.toString("utf8").replace(/^\uFEFF/, ""));
    assertPublic(raw[name]);
  }
  const projectNames = (rows) =>
    Object.fromEntries(
      Object.entries(rows).map(([id, meta]) => [
        id,
        { cn: meta.cn || "", en: meta.en || "", titleCn: meta.titleCn || "" },
      ]),
    );
  const originalHashes = new Map(
    raw.resources
      .filter((row) => digest(row.sha256))
      .map((row) => [row.canonical, row.sha256]),
  );
  const catalog = {
    sections: raw.sections,
    resources: raw.resources.map((row) =>
      Object.fromEntries(
        resourceFields
          .filter((key) => Object.hasOwn(row, key))
          .map((key) => [key, row[key]]),
      ),
    ),
    manifest: raw.manifest.map((row) => ({
      ...row,
      ...(originalHashes.has(row.canonical) && !row.sha256
        ? { sha256: originalHashes.get(row.canonical) }
        : {}),
    })),
    heroes: projectNames(raw.heroes),
    monsters: projectNames(raw.monsters),
    cardNames: raw.card_names,
    matchingRules: raw["matching-rules"],
    sources: [],
    relations: [],
    spriteRegions: [],
    layouts: [],
  };
  validateCatalog(catalog);
  return { catalog, hashes };
}

/** 校验发布前的公共引用和核心身份；实际安装仍由宿主执行完整 Rust 校验。 */
export function validateCatalog(catalog) {
  assertPublic(catalog);
  for (const name of [
    "manifest",
    "sources",
    "relations",
    "spriteRegions",
    "layouts",
  ])
    if (catalog[name] !== undefined && !Array.isArray(catalog[name]))
      throw new Error("公共资料集合必须是列表");
  if (
    !Array.isArray(catalog.sections) ||
    !catalog.sections.length ||
    catalog.sections.length > 256 ||
    !Array.isArray(catalog.resources) ||
    !catalog.resources.length
  )
    throw new Error("公共目录缺少部位或资源");
  const parts = new Map();
  for (const part of catalog.sections) {
    if (!token(part.key) || !token(part.category) || parts.has(part.key))
      throw new Error("部位无效或重复");
    if (
      typeof part.regex !== "string" ||
      part.regex.length > 4096 ||
      /\(\?(?!:)|\\[1-9kg]/.test(part.regex)
    )
      throw new Error("部位正则超出共享能力");
    parts.set(part.key, new RegExp(part.regex));
  }
  const keys = new Set(),
    identities = new Map();
  for (const row of catalog.resources) {
    if (keys.has(row.key) || identities.has(row.canonical))
      throw new Error("重复完整资源身份");
    if (
      !token(row.canonical) ||
      !token(row.entityId) ||
      !parts.get(row.section)?.exec(row.canonical)?.[1] ||
      row.key !== `${row.section}/${row.canonical}` ||
      row.fullName !== row.canonical ||
      row.applicationSlot !== row.canonical
    )
      throw new Error("资源完整身份无效");
    keys.add(row.key);
    identities.set(row.canonical, row);
  }
  const manifests = new Set();
  for (const row of catalog.manifest) {
    const target = identities.get(row.canonical);
    if (
      !target ||
      target.section !== row.section ||
      target.entityId !== (row.heroId || row.entityId) ||
      manifests.has(row.canonical)
    )
      throw new Error("清单引用无效或重复");
    if (row.sha256 && !digest(row.sha256)) throw new Error("清单来源摘要无效");
    manifests.add(row.canonical);
  }
  const sources = new Set();
  for (const row of catalog.sources || []) {
    if (
      !row.id ||
      !row.snapshot ||
      !row.kind ||
      keys.has(row.id) ||
      sources.has(row.id) ||
      (row.resourceKey && !keys.has(row.resourceKey))
    )
      throw new Error("来源身份或引用无效");
    if (row.sha256 && !digest(row.sha256)) throw new Error("来源摘要无效");
    sources.add(row.id);
  }
  for (const row of catalog.relations || [])
    if (
      !row.kind ||
      ![...keys, ...sources].includes(row.from) ||
      ![...keys, ...sources].includes(row.to)
    )
      throw new Error("来源关系引用无效");
  const rules = catalog.matchingRules;
  if (
    !rules ||
    !rules.aliases ||
    !rules.overrides ||
    !Array.isArray(rules.rejected)
  )
    throw new Error("匹配规则格式无效");
  for (const values of Object.values(rules.aliases))
    if (
      !Array.isArray(values) ||
      values.some((key) => !keys.has(key) && !identities.has(key))
    )
      throw new Error("匹配别名引用无效");
  if (Object.values(rules.overrides).some((key) => !keys.has(key)))
    throw new Error("匹配覆盖引用无效");
  validateProfessional(catalog);
}

function confirmedPart(parts, key, selected, entityIds) {
  const part = parts.find((item) => new RegExp(item.regex).test(key));
  if (!part) return undefined;
  const match = new RegExp(part.regex).exec(key),
    id = match?.[1];
  if (!id) return undefined;
  // 显式角色筛选仅用于局部验收；正式默认构建覆盖全部已声明部位。
  if (selected && (!selected.has(id) || !["heroes", "lands"].includes(part.category))) return undefined;
  if (part.category !== "heroes" && part.category !== "lands") return { part, id };
  if (!/^\d+$/.test(id) || (part.category === "heroes" && !entityIds.has(id))) return undefined;
  const rest = key.slice(match[0].length).replace(/_sfw$/, "");
  if (part.key === "busts") {
    const suffix = /^_(?:(Max|[0-9]{2})_)?[0-9]$/.exec(rest);
    if (
      !suffix ||
      suffix[1] === "00" ||
      (suffix[1] === "Max" && !id.startsWith("1"))
    )
      return undefined;
  } else if (part.stripSkin || ["land", "platform"].includes(part.key)) {
    if (rest) return undefined;
  } else if (
    !/^(?:_(?:Max|[0-9]{2}))?$/.test(rest) ||
    rest === "_00" ||
    (rest === "_Max" && !id.startsWith("1"))
  )
    return undefined;
  return { part, id };
}

function newResource(part, canonical, id, catalog) {
  const category = part.category === "heroes" && Object.hasOwn(catalog.monsters, id) ? "monsters" : part.category;
  const meta = (category === "monsters" ? catalog.monsters[id] : catalog.heroes[id]) || {},
    key = `${part.key}/${canonical}`,
    shared = !["heroes", "monsters"].includes(category) || ["account_background", "item_icons"].includes(part.key);
  const skin = !["land", "platform", "item_icons"].includes(part.key)
    ? /_(Max|[0-9]{2})(?:_\d)?$/.exec(canonical.replace(/_sfw$/, ""))?.[1]
    : undefined;
  const variant = skin || "base",
    order =
      variant === "Max" ? 1 : variant === "base" ? 0 : Number(variant) + 1;
  return {
    key,
    category,
    entityId: id,
    entityName: catalog.cardNames[part.key]?.[id] || meta.cn || `未收录名称 · ${id}`,
    nameKnown: !!(catalog.cardNames[part.key]?.[id] || meta.cn),
    aliases: [...new Set([meta.cn, meta.en, meta.titleCn].filter(Boolean))],
    section: part.key,
    sectionLabel: part.label,
    resourceLabel: part.label,
    canonical,
    fullName: canonical,
    applicationSlot: canonical,
    groupKey: part.category === "lands" ? `land:${id}` : key,
    variantKey: shared ? "shared" : variant,
    variantLabel: shared
      ? "公共资源"
      : variant === "Max"
        ? "契约皮"
        : variant === "base"
          ? "原皮"
          : `皮肤${Number(variant)}`,
    variantOrder: shared ? 1000 : order,
    originalUrl: null,
    originalStatus: "not-extracted",
    files: [],
    activeHash: null,
    disabled: false,
  };
}

/** 旧目录完整保留，默认合并全部已声明部位；未知界面只登记来源。 */
export function buildCatalog({
  configDir,
  cacheDir,
  verificationPath,
  heroes,
  professionalPath,
}) {
  const { catalog, hashes } = readSeed(configDir),
    input = readVerifiedSources(cacheDir, verificationPath);
  const selected = heroes ? new Set(heroes) : undefined;
  if (selected && [...selected].some((id) => !/^\d+$/.test(id)))
    throw new Error("角色筛选必须使用完整数字身份");
  // 同一缓存中明确的 Monster 资源能证明实体归属，不能仅凭 Hero 前缀推断为角色。
  for (const entry of input.entries) {
    const id = /^UT_Monster_(?:Bust|Card|ProfilePhoto)_(\d+)(?:_|$)/.exec(entry.key)?.[1];
    if (id && !Object.hasOwn(catalog.monsters, id)) catalog.monsters[id] = { cn: "", en: "", titleCn: "" };
  }
  const entityIds = new Set([...Object.keys(catalog.heroes), ...Object.keys(catalog.monsters)]);
  const resources = new Map(
    catalog.resources.map((row) => [row.canonical, row]),
  );
  const added = [],
    sourceOnly = [],
    evidenceEntries = [];
  for (const entry of input.entries) {
    let resource = resources.get(entry.key),
      addedNow = false;
    if (!resource) {
      const confirmed = confirmedPart(catalog.sections, entry.key, selected, entityIds);
      if (confirmed) {
        resource = newResource(
          confirmed.part,
          entry.key,
          confirmed.id,
          catalog,
        );
        resources.set(entry.key, resource);
        catalog.resources.push(resource);
        catalog.manifest.push({
          heroId: confirmed.id,
          section: confirmed.part.key,
          canonical: entry.key,
          sha256: entry.sha256,
          preview: false,
        });
        added.push(resource.key);
        addedNow = true;
      }
    }
    if (resource && !addedNow) {
      const manifest = catalog.manifest.find((row) => row.canonical === entry.key);
      if (manifest) manifest.sha256 = entry.sha256;
    }
    const source = {
      id: `texture:${entry.key}`,
      snapshot: `cache-${input.sourceDigest}`,
      kind: "texture2d",
      addressKey: entry.key,
      sha256: entry.sha256,
      bytes: entry.bytes,
      width: entry.width,
      height: entry.height,
      status: "partial",
      ...(resource ? { resourceKey: resource.key } : {}),
    };
    catalog.sources.push(source);
    if (resource)
      catalog.relations.push({
        from: source.id,
        to: resource.key,
        kind: "original-texture",
      });
    else sourceOnly.push(source.id);
    evidenceEntries.push({
      id: source.id,
      addressKey: entry.key,
      sha256: entry.sha256,
      status: "partial",
      currentEvidence: "png-header-and-digest-reverified",
      classification: addedNow
        ? "registered-new"
        : resource
          ? "registered-existing"
          : "source-only",
    });
  }
  catalog.resources.sort((a, b) =>
    a.key < b.key ? -1 : a.key > b.key ? 1 : 0,
  );
  catalog.manifest.sort((a, b) =>
    a.canonical < b.canonical ? -1 : a.canonical > b.canonical ? 1 : 0,
  );
  catalog.sources.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  let professionalSha256;
  if (professionalPath) {
    const raw = fs.readFileSync(professionalPath),
      supplied = JSON.parse(raw.toString("utf8").replace(/^\uFEFF/, ""));
    assertPublic(supplied);
    appendProfessional(catalog, supplied);
    professionalSha256 = sha256(raw);
  }
  validateCatalog(catalog);
  const evidence = {
    schema: 1,
    status: "partial",
    coverage: "partial",
    currentGameEvidence: "unverified",
    sourceManifestSha256: input.sourceDigest,
    verificationSha256: input.reportDigest,
    sourceCatalogSha256: input.report.catalogSourceSha256 || null,
    sourceCatalogStatus:
      input.report.catalogSourceStatus || "recorded-not-rehashed",
    upstreamStatus: input.manifest.status || "unknown",
    seedSha256: hashes,
    verifiedPngCount: input.entries.length,
    addedResourceKeys: added,
    sourceOnlyCount: sourceOnly.length,
    entries: evidenceEntries,
    ...(professionalSha256
      ? { professionalSha256, professionalEvidence: "provided-needs-review" }
      : {}),
  };
  assertPublic(evidence);
  return { catalog, evidence };
}
