// Modified by OpenAI - 2026-12-10
// 专业来源、关系、精灵区域与布局由调用方明确提供，生成器只校验和合并引用。
const collections = ["sources", "relations", "spriteRegions", "layouts"];
const text = (value) =>
  typeof value === "string" && value.length > 0 && value.length <= 4096;
const digest = (value) =>
  typeof value === "string" && /^[a-fA-F0-9]{64}$/.test(value);

/** 专业资料不能重定义核心目录；重复对象身份一律拒绝，保留各记录的复核状态。 */
export function appendProfessional(catalog, supplied) {
  if (
    !supplied ||
    typeof supplied !== "object" ||
    Array.isArray(supplied) ||
    Object.keys(supplied).some((key) => !collections.includes(key))
  )
    throw new Error("专业资料只能提供四个专业集合");
  for (const name of collections) {
    const rows = supplied[name] === undefined ? [] : supplied[name];
    if (!Array.isArray(rows)) throw new Error("专业集合必须是列表");
    const identity =
      name === "relations"
        ? (row) => JSON.stringify([row.from, row.to, row.kind])
        : (row) => row.id;
    const existing = new Set((catalog[name] || []).map(identity));
    for (const row of rows) {
      if (!row || typeof row !== "object" || existing.has(identity(row)))
        throw new Error("专业资料身份重复或冲突");
      existing.add(identity(row));
    }
    catalog[name] = [...(catalog[name] || []), ...rows];
  }
}

function vector(row, field, length) {
  const value = row[field];
  if (
    !Array.isArray(value) ||
    value.length !== length ||
    value.some(
      (number) => !Number.isFinite(number) || Math.abs(number) > 1000000,
    )
  )
    throw new Error(`精灵区域 ${field} 无效`);
  return value;
}

/** 专业引用沿用宿主规则；已知图集的修订、尺寸和摘要不得跨来源拼接。 */
export function validateProfessional(catalog) {
  const keys = new Set(catalog.resources.map((row) => row.key)),
    sources = new Map((catalog.sources || []).map((row) => [row.id, row]));
  const known = new Set([...keys, ...sources.keys()]);
  const reference = (value, allowed, optional = false) => {
    if (optional && (value === undefined || value === null)) return;
    if (!text(value) || !allowed.has(value))
      throw new Error("专业资料引用不存在");
  };
  for (const source of sources.values())
    for (const field of ["width", "height", "bytes"]) {
      if (
        source[field] !== undefined &&
        (!Number.isSafeInteger(source[field]) ||
          source[field] < 1 ||
          source[field] > 2 ** 40)
      )
        throw new Error("专业来源尺寸或大小无效");
    }
  const regionIds = new Set();
  for (const row of catalog.spriteRegions || []) {
    if (!text(row.id) || regionIds.has(row.id) || !text(row.sourceRevision))
      throw new Error("精灵区域身份重复或无效");
    regionIds.add(row.id);
    reference(row.resourceKey, keys, true);
    reference(row.atlasKey, known);
    const rect = vector(row, "rect", 4),
      original = vector(row, "originalSize", 2);
    vector(row, "offset", 2);
    if (
      rect[0] < 0 ||
      rect[1] < 0 ||
      rect[2] <= 0 ||
      rect[3] <= 0 ||
      original.some((number) => number <= 0) ||
      typeof row.rotated !== "boolean"
    )
      throw new Error("精灵区域尺寸或旋转状态无效");
    const source = sources.get(row.atlasKey);
    if (
      source &&
      (source.snapshot !== row.sourceRevision ||
        (source.width && rect[0] + rect[2] > source.width) ||
        (source.height && rect[1] + rect[3] > source.height))
    )
      throw new Error("精灵区域来源修订或边界不一致");
    if (
      row.sourceSha256 !== undefined &&
      (!digest(row.sourceSha256) ||
        (source?.sha256 && source.sha256 !== row.sourceSha256))
    )
      throw new Error("精灵区域来源摘要不一致");
  }
  const layouts = new Set();
  for (const row of catalog.layouts || []) {
    if (
      !text(row.id) ||
      layouts.has(row.id) ||
      !text(row.revision) ||
      !Array.isArray(row.nodes)
    )
      throw new Error("布局身份、修订或节点列表无效");
    layouts.add(row.id);
    const nodes = new Set();
    for (const node of row.nodes) {
      if (!text(node.id) || nodes.has(node.id))
        throw new Error("布局节点身份重复或无效");
      nodes.add(node.id);
      reference(node.resourceKey, keys, true);
    }
  }
}
