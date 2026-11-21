// 按来源项目的分级规则选择唯一资源；展示名称参与匹配，完整槽位与原始分区不变。
export type MatchResource = {
  key: string;
  canonical: string;
  section: string;
  entityId?: string;
  variantKey?: string;
  name?: string;
  aliases?: string[];
};
export type MatchingRules = {
  aliases: Record<string, string[]>;
  overrides: Record<string, string>;
  rejected: string[];
};
export type MatchResult = {
  status: "matched" | "ambiguous" | "unmatched" | "rejected";
  rule: string;
  candidates: string[];
  key?: string;
};

/** 仅统一查询名称，不修改资源的完整身份，也不改变导入支持的文件格式。 */
export function normalizeName(value: string): string {
  return value
    .replace(/\\/g, "/")
    .split("/")
    .pop()!
    .toLowerCase()
    .replace(/\.disabled$/i, "")
    .replace(/\.(png|webp|jpe?g|gif)$/i, "")
    .replace(/[\s.-]+/g, "_");
}

function resolve(rows: MatchResource[], rule: string): MatchResult {
  const candidates = [...new Set(rows.map((row) => row.key))];
  return candidates.length === 1
    ? { status: "matched", rule, candidates, key: candidates[0] }
    : { status: "ambiguous", rule, candidates };
}

/**
 * 高级规则命中后立即返回唯一结果或歧义；低级规则不能掩盖高级歧义。
 * 身份规则仅接受调用方明确提供的实体、分区和变体，不解析数字后缀猜身份。
 */
export function matchPlayerResource(
  query: Partial<MatchResource> & { canonical: string },
  resources: MatchResource[],
  rules: MatchingRules,
): MatchResult {
  if (rules.rejected.includes(query.canonical))
    return { status: "rejected", rule: "explicit-rejection", candidates: [] };
  const scoped = resources.filter(
    (row) => !query.section || row.section === query.section,
  );
  // 查询来自任意本地文件名，只有维护配置显式声明的自有键才参与别名规则。
  const aliases = Object.hasOwn(rules.aliases, query.canonical)
    ? rules.aliases[query.canonical]
    : [];
  const override = Object.hasOwn(rules.overrides, query.canonical)
    ? rules.overrides[query.canonical]
    : undefined;
  const levels: [string, () => MatchResource[]][] = [
    [
      "canonical",
      () => {
        const exact = resources.filter(
          (row) => row.canonical === query.canonical,
        );
        const sameSection = exact.filter(
          (row) => !query.section || row.section === query.section,
        );
        // 官方可以跨分区复用同一素材；仅在精确名称唯一时承认该引用。
        return sameSection.length ? sameSection : exact;
      },
    ],
    [
      "normalized",
      () =>
        scoped.filter(
          (row) =>
            normalizeName(row.canonical) === normalizeName(query.canonical),
        ),
    ],
    [
      "identity",
      () =>
        query.entityId && query.section && typeof query.variantKey === "string"
          ? scoped.filter(
              (row) =>
                row.entityId === query.entityId &&
                row.variantKey === query.variantKey,
            )
          : [],
    ],
    [
      "maintenance",
      () =>
        scoped.filter(
          (row) =>
            override === row.key ||
            aliases.includes(row.key) ||
            aliases.includes(row.canonical),
        ),
    ],
    [
      "name",
      () => {
        const text = normalizeName(query.canonical);
        // 保留来源的四字符门槛，短简称继续由已有搜索和明确归属选择处理。
        return text.length < 4
          ? []
          : scoped.filter((row) =>
              [row.name || "", ...(row.aliases || [])].some((name) =>
                normalizeName(name).includes(text),
              ),
            );
      },
    ],
  ];
  for (const [rule, find] of levels) {
    const rows = find();
    if (rows.length) return resolve(rows, rule);
  }
  return { status: "unmatched", rule: "none", candidates: [] };
}
