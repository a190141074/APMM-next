// Modified by OpenAI - 2026-12-10
// 图片工作台的范围、选择和预览规则共用工作区公共目录；修改于 2026-12-10。
import sectionDefinitions from "../../../config/sections.json";
import { labels } from "./resources";

import type { AssetQuery as AssetQueryWire } from "../ipc/generated/AssetQuery";
import type { AssetScope as AssetScopeWire } from "../ipc/generated/AssetScope";
import type { AssetWorkbenchCheck as AssetCheckWire } from "../ipc/generated/AssetWorkbenchCheck";
import type { AssetQueryResult } from "../ipc/generated/AssetQueryResult";
import type { CatalogView } from "../ipc/generated/CatalogView";
export type AssetSection = Pick<
  CatalogView["sections"][number],
  "key" | "label" | "category"
>;

// 筛选器允许省略尚未启用的条件；字段名称与值类型直接继承宿主生成协议。
export type AssetQuery = {
  [Key in keyof AssetQueryWire]?: Exclude<AssetQueryWire[Key], null>;
};
export type AssetScope = Omit<AssetScopeWire, "query" | "queries"> & {
  query: AssetQuery;
  queries?: AssetQuery[];
};
export type { AssetRecord } from "../ipc/generated/AssetRecord";
export type { AssetQueryResult };
export type { AssetResolvedSelection } from "../ipc/generated/AssetResolvedSelection";
export type AssetCheck = Pick<AssetCheckWire, "supported" | "needsScan"> &
  Partial<
    Pick<AssetCheckWire, "message" | "sourceVersion" | "scopedExtraction">
  >;
export type AssetNavigationRequest = {
  resourceKey?: string;
  category?: string;
  entityId?: string;
  section?: string;
};

export const ASSET_PAGE_SIZE = 72;
/** 仅旧协议夹具省略目录时回退种子，正式页面传入同一工作区快照。 */
export function assetCategoryOptions(
  sections: readonly AssetSection[] = sectionDefinitions,
) {
  return [...new Set(sections.map((part) => part.category))].map((key) => ({
    key,
    label: labels[key as keyof typeof labels] || key,
  }));
}
export const assetCategories = assetCategoryOptions();
export const ASSET_TOOL_DEFAULT_SCOPE_KEY = "apmm.asset-tool.extract-scope";

export function assetDefaultCategory(
  value: string | null,
  sections?: readonly AssetSection[],
): string {
  const aliases: Record<string, string> = {
    hero: "heroes",
    monster: "monsters",
    relic: "chips",
    cursor: "cursors",
    all: "",
  };
  const category = value ? (aliases[value] ?? value) : "";
  return assetCategoryOptions(sections).some((item) => item.key === category)
    ? category
    : "";
}
export const assetStatusOptions = [
  { value: "", label: "全部状态" },
  { value: "ready", label: "原图已就绪" },
  { value: "pending", label: "尚未提取" },
  { value: "stale", label: "等待更新" },
  { value: "failed", label: "提取失败" },
  { value: "missing", label: "依赖缺失" },
  { value: "unsupported", label: "暂不支持" },
];

/** 查询不扩大为固定名单；分页只影响浏览，保存方案时另行移除。 */
export function assetQuery(value: AssetQuery): AssetQuery {
  const query: AssetQuery = {};
  if (value.category) query.category = value.category;
  if (value.sections?.length) query.sections = [...new Set(value.sections)];
  if (value.entityIds?.length) query.entityIds = [...new Set(value.entityIds)];
  if (value.ids?.length) query.ids = [...new Set(value.ids)];
  if (value.search?.trim()) query.search = value.search.trim();
  if (value.status) query.status = value.status;
  query.offset = Math.max(0, Math.floor(value.offset || 0));
  query.limit = Math.max(
    1,
    Math.min(200, Math.floor(value.limit || ASSET_PAGE_SIZE)),
  );
  return query;
}

export function savedAssetScope(
  name: string,
  value: AssetQuery,
  id: string,
): AssetScope {
  const { offset: _offset, limit: _limit, ...query } = assetQuery(value);
  return { id, name: name.trim() || "未命名范围", query };
}

export function assetScopeQueries(scope: AssetScope): AssetQuery[] {
  return scope.queries?.length ? scope.queries : [scope.query];
}

export function savedCombinedAssetScope(
  name: string,
  queries: AssetQuery[],
  id: string,
): AssetScope {
  const unique = [
    ...new Map(
      queries.map((query) => {
        const clean = savedAssetScope(name, query, id).query;
        return [JSON.stringify(clean), clean];
      }),
    ).values(),
  ];
  return {
    id,
    name: name.trim() || "组合范围",
    query: unique[0] || {},
    queries: unique,
  };
}

/** 已加入的范围与手选图片优先于当前浏览条件，分页不参与范围任务。 */
export function assetSelectionQueries(
  current: AssetQuery,
  ranges: AssetScope[],
  manualIds: readonly string[],
): AssetQuery[] {
  const queries = [
    ...ranges.flatMap(assetScopeQueries),
    ...(manualIds.length ? [{ ids: [...manualIds] }] : []),
  ];
  return savedCombinedAssetScope("", queries.length ? queries : [current], "")
    .queries!;
}

/** 未选方向的空查询不能隐式代表全部图片。 */
export function assetHasDirection(query: AssetQuery): boolean {
  return !!(
    (query.category && query.category !== "all") ||
    query.sections?.length ||
    query.entityIds?.length ||
    query.ids?.length ||
    query.search?.trim()
  );
}

/** 非注册部位来自实际发现索引，也可能由未指定分类的部位筛选进入。 */
export function assetRequiresDiscovery(
  queries: AssetQuery[],
  sections: readonly AssetSection[] = sectionDefinitions,
): boolean {
  const registeredAssetSections = new Set(sections.map((part) => part.key));
  return queries.some(
    (query) =>
      query.category === "ui" ||
      query.category === "unclassified" ||
      query.sections?.some((section) => !registeredAssetSections.has(section)),
  );
}

/** 部位列表本身取并集；拆开注册与发现部位时保留其余条件的交集。 */
export function splitAssetDiscoveryQueries(
  queries: AssetQuery[],
  sections: readonly AssetSection[] = sectionDefinitions,
): AssetQuery[] {
  const registeredAssetSections = new Set(sections.map((part) => part.key));
  return queries.flatMap((query) => {
    if (
      query.category === "ui" ||
      query.category === "unclassified" ||
      !query.sections?.length
    )
      return [query];
    const registered = query.sections.filter((section) =>
      registeredAssetSections.has(section),
    );
    const discovered = query.sections.filter(
      (section) => !registeredAssetSections.has(section),
    );
    return registered.length && discovered.length
      ? [
          { ...query, sections: registered },
          { ...query, sections: discovered },
        ]
      : [query];
  });
}

export function toggleAssetSelection(
  selected: readonly string[],
  id: string,
): string[] {
  return selected.includes(id)
    ? selected.filter((key) => key !== id)
    : [...selected, id];
}

export function addAssetSelection(
  selected: readonly string[],
  added: readonly string[],
): string[] {
  return [...new Set([...selected, ...added])];
}

export function assetNavigationQuery(
  detail: AssetNavigationRequest,
): AssetQuery {
  const query: AssetQuery = {};
  if (detail.category) query.category = detail.category;
  if (detail.entityId) query.entityIds = [detail.entityId];
  if (detail.section) query.sections = [detail.section];
  if (detail.resourceKey)
    query.search = detail.resourceKey.slice(
      detail.resourceKey.indexOf("/") + 1,
    );
  return query;
}

export function assetStatusLabel(status: string) {
  return status === "retired"
    ? "当前版本已移除"
    : assetStatusOptions.find((option) => option.value === status)?.label ||
        status;
}

/** 预览缩放只影响画布显示，不重采样或改写原图文件。 */
export function assetPreviewScale(
  width: number,
  height: number,
  viewportWidth: number,
  viewportHeight: number,
  zoom: "fit" | number,
): number {
  if (zoom !== "fit") return Math.max(0.1, Math.min(8, zoom));
  return width > 0 && height > 0
    ? Math.min(
        1,
        Math.max(0.01, viewportWidth / width),
        Math.max(0.01, viewportHeight / height),
      )
    : 1;
}

export function emptyAssetResult(): AssetQueryResult {
  return {
    items: [],
    total: 0,
    catalogFingerprint: "",
    sourceVersion: "",
    scannedAt: 0,
    needsScan: true,
    coverage: "none",
    warnings: [],
    facets: { categories: [], sections: [], entities: [] },
  };
}

/** 统一读取新旧批量报告，保留单项身份供精确重试使用。 */
export function assetTaskErrors(
  result: unknown,
): Array<{ id?: string; name: string; message: string }> {
  if (!result || typeof result !== "object") return [];
  const report = result as Record<string, unknown>;
  const own = Array.isArray(report.errors)
    ? report.errors.flatMap((error) => {
        if (!error || typeof error !== "object") return [];
        const item = error as Record<string, unknown>;
        return [
          {
            ...(typeof item.id === "string" ? { id: item.id } : {}),
            name: typeof item.name === "string" ? item.name : "图片处理",
            message:
              typeof item.message === "string" ? item.message : "处理失败",
          },
        ];
      })
    : [];
  return [
    ...own,
    ...(Array.isArray(report.categories)
      ? report.categories.flatMap(assetTaskErrors)
      : []),
  ];
}
