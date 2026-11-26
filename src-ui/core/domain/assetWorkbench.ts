// 图片工作台的范围、选择和预览规则；修改于 2026-11-26。
import sectionDefinitions from "../../../config/sections.json";
import { labels } from "./resources";

export type AssetQuery = {
  category?: string;
  sections?: string[];
  entityIds?: string[];
  ids?: string[];
  search?: string;
  status?: string;
  offset?: number;
  limit?: number;
};
export type AssetScope = {
  id: string;
  name: string;
  query: AssetQuery;
  queries?: AssetQuery[];
};
export type AssetRecord = {
  id: string;
  name: string;
  kind: "texture" | "sprite" | "fgui-sprite";
  category: string;
  section: string;
  entityId: string | null;
  entityName: string | null;
  resourceKey: string | null;
  canonical: string | null;
  packageName: string | null;
  width: number | null;
  height: number | null;
  status: string;
  imagePath: string | null;
  sha256: string | null;
  atlasId: string | null;
  diagnostic: string | null;
};
export type AssetQueryResult = {
  items: AssetRecord[];
  total: number;
  catalogFingerprint: string;
  sourceVersion: string;
  scannedAt: number;
  needsScan: boolean;
  warnings: string[];
  facets: {
    categories: Array<{ key: string; label: string; count: number }>;
    sections: Array<{
      key: string;
      label: string;
      category: string;
      count: number;
    }>;
    entities: Array<{
      id: string;
      name: string;
      category: string;
      count: number;
    }>;
  };
};
export type AssetCheck = {
  supported: boolean;
  needsScan: boolean;
  message?: string;
  sourceVersion?: string;
};
export type AssetResolvedSelection = {
  ids: string[];
  catalogFingerprint: string;
};
export type AssetNavigationRequest = {
  resourceKey?: string;
  category?: string;
  entityId?: string;
  section?: string;
};

export const ASSET_PAGE_SIZE = 72;
export const assetCategories = [
  ...new Set(sectionDefinitions.map((part) => part.category)),
].map((key) => ({ key, label: labels[key as keyof typeof labels] || key }));
export const ASSET_TOOL_DEFAULT_SCOPE_KEY = "apmm.asset-tool.extract-scope";

export function assetDefaultCategory(value: string | null): string {
  const aliases: Record<string, string> = {
    hero: "heroes",
    monster: "monsters",
    relic: "chips",
    cursor: "cursors",
    all: "",
  };
  const category = value ? (aliases[value] ?? value) : "";
  return assetCategories.some((item) => item.key === category) ? category : "";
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
