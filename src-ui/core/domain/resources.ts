// Modified by OpenAI - 2026-12-10
// 修改日期：2026-12-10。紧凑列表保留实体归属，注册分类优先使用工作区目录快照。
import { rankScopedSearch, type SearchMode } from "./resourceSearch";
import type { ResourceRecord } from "../ipc/generated/ResourceRecord";
import sectionDefinitions from "../../../config/sections.json";
export type Route =
  | "overview"
  | "presets"
  | "heroes"
  | "cards"
  | "monsters"
  | "chips"
  | "lands"
  | "cursors"
  | "cosmetics"
  | "dice"
  | "items"
  | "maps"
  | "temporary"
  | "apx"
  | "workshop"
  | "author"
  | "auxiliary"
  | "debug"
  | "tasks"
  | "settings";
export const labels: Record<Route, string> = {
  overview: "总览",
  presets: "预设",
  heroes: "角色",
  cards: "卡面",
  monsters: "怪物",
  chips: "筹码",
  lands: "地块",
  cursors: "鼠标",
  cosmetics: "更多",
  dice: "骰子",
  items: "道具",
  maps: "地图与事件",
  temporary: "临时",
  apx: "APX 插件",
  workshop: "创意工坊",
  author: "投稿",
  auxiliary: "插件市场",
  debug: "调试",
  tasks: "任务",
  settings: "设置",
};
export type Filter = "all" | "applied" | "has-mod" | "no-mod";
export {
  searchText,
  matchesSearch,
  editDistance,
  searchScore,
  rankSearch,
  type SearchMode,
} from "./resourceSearch";
export function slotOfResource(r: ResourceRecord) {
  return {
    category: registeredCategory(r),
    heroId: r.entityId,
    sectionKey: r.section,
    canonical: r.canonical,
  };
}
export function resourceGroupKey(
  r: ResourceRecord,
  route: string = r.category,
) {
  return ["heroes", "monsters", "chips"].includes(route)
    ? r.entityId
    : ["lands", "cursors"].includes(route)
      ? r.groupKey
      : r.key;
}
export function variantGroups(rows: ResourceRecord[], byPart = false) {
  const groups = new Map<
    string,
    { key: string; label: string; order: number; rows: ResourceRecord[] }
  >();
  for (const r of rows) {
    const key = byPart ? r.section : r.variantKey;
    const group = groups.get(key) || {
      key,
      label: byPart ? r.sectionLabel : r.variantLabel,
      order: byPart ? 0 : r.variantOrder,
      rows: [],
    };
    group.rows.push(r);
    groups.set(key, group);
  }
  return [...groups.values()]
    .sort((a, b) => a.order - b.order)
    .map((g) => ({
      ...g,
      rows: g.rows.sort(
        (a, b) =>
          a.variantOrder - b.variantOrder ||
          a.section.localeCompare(b.section) ||
          a.canonical.localeCompare(b.canonical, undefined, { numeric: true }),
      ),
    }));
}
const sectionCategories = new Map(
  sectionDefinitions.map((section) => [section.key, section.category]),
);
/** 槽位协议保留部位注册分类，不能用展示归属或存储容器替代。 */
export function registeredCategory(r: ResourceRecord) {
  // 旧夹具尚无注册分类时兼容种子；正式工作区始终提供后端验证的分类。
  return r.registeredCategory ?? sectionCategories.get(r.section) ?? r.category;
}
/** 显示归属可由官方对象引用覆盖，候选库仍按真实部位的注册分类读取。 */
export function storageCategory(r: ResourceRecord) {
  return registeredCategory(r) === "monsters" ? "monsters" : "heroes";
}
export function isResourceApplied(r: ResourceRecord) {
  return !!r.activeHash && !r.disabled;
}
export function matchesResourceFilter(r: ResourceRecord, filter: Filter) {
  return (
    filter === "all" ||
    (filter === "applied" && isResourceApplied(r)) ||
    (filter === "has-mod" && r.files.length > 0) ||
    (filter === "no-mod" && r.files.length === 0)
  );
}
export function filterResources(
  rows: ResourceRecord[],
  route: Route,
  search: string,
  filter: Filter,
  section: string,
  mode: SearchMode = "smart",
) {
  return rankScopedSearch(
    rows,
    search,
    mode,
    JSON.stringify([route, section, filter]),
    (r) =>
      r.category === route &&
      (!section || r.section === section) &&
      matchesResourceFilter(r, filter),
  ).map((x) => x.row);
}
export function groupResources(rows: ResourceRecord[], route: Route) {
  const groups = new Map<string, ResourceRecord[]>();
  for (const r of rows) {
    const key = resourceGroupKey(r, route);
    const group = groups.get(key);
    if (group) group.push(r);
    else groups.set(key, [r]);
  }
  return [...groups.entries()].map(([key, resources]) => ({ key, resources }));
}
export type ResourceGroup = ReturnType<typeof groupResources>[number];
export type ResourceListEntry =
  | {
      kind: "heading";
      key: string;
      label: string;
      count: number;
      depth: 0 | 1;
      entity: boolean;
    }
  | { kind: "resource"; key: string; row: ResourceRecord; depth: 0 | 1 };
/** 展示层保留原记录与槽位身份；折叠键包含实体，避免同名部位跨组联动。 */
export function resourceListEntries(
  rows: ResourceRecord[],
  collapsed: ReadonlySet<string> = new Set(),
  order: "skin" | "part" = "skin",
): ResourceListEntry[] {
  const entries: ResourceListEntry[] = [];
  const hierarchical = ["heroes", "monsters", "chips"].includes(
    rows[0]?.category,
  );
  const entities = hierarchical
    ? groupResources(rows, rows[0].category as Route)
    : [{ key: "flat", resources: rows }];
  for (const group of entities) {
    const entityKey = JSON.stringify([
      "entity",
      group.resources[0]?.category,
      group.key,
    ]);
    if (hierarchical) {
      entries.push({
        kind: "heading",
        key: entityKey,
        label: group.resources[0].entityName,
        count: group.resources.length,
        depth: 0,
        entity: true,
      });
      if (collapsed.has(entityKey)) continue;
    }
    const skinFirst =
      group.resources[0]?.category === "heroes" && order === "skin";
    const parts = hierarchical
      ? variantGroups(group.resources, !skinFirst)
      : [
          ...group.resources
            .reduce((parts, row) => {
              const part = parts.get(row.section) ?? {
                key: row.section,
                label: row.sectionLabel,
                rows: [],
              };
              part.rows.push(row);
              parts.set(row.section, part);
              return parts;
            }, new Map<string, { key: string; label: string; rows: ResourceRecord[] }>())
            .values(),
        ];
    for (const part of parts) {
      const partKey = JSON.stringify([
        skinFirst ? "skin" : "part",
        entityKey,
        part.key,
      ]);
      entries.push({
        kind: "heading",
        key: partKey,
        label: part.label,
        count: part.rows.length,
        depth: hierarchical ? 1 : 0,
        entity: false,
      });
      if (collapsed.has(partKey)) continue;
      for (const row of part.rows)
        entries.push({
          kind: "resource",
          key: row.key,
          row,
          depth: hierarchical ? 1 : 0,
        });
    }
  }
  return entries;
}
export function resourceGroupSummary({ resources }: ResourceGroup) {
  return {
    cover:
      resources.find(
        (r) => r.section === "card" || r.section === "monster_card",
      ) || resources[0],
    mods: resources.reduce((total, r) => total + r.files.length, 0),
    applied: resources.filter(isResourceApplied).length,
  };
}
// 角色先按完整实体判断状态；搜索和部位只决定是否展示，不裁剪封面与统计。
export function filterResourceGroups(
  rows: ResourceRecord[],
  route: Route,
  search: string,
  filter: Filter,
  section: string,
  mode: SearchMode = "smart",
) {
  const fullGroups = groupResources(
    rows.filter((r) => r.category === route),
    route,
  );
  const visibleRows = filterResources(
    rows,
    route,
    search,
    route === "heroes" ? "all" : filter,
    section,
    mode,
  );
  const order = new Map<string, number>();
  for (const row of visibleRows) {
    const key = resourceGroupKey(row, route);
    if (!order.has(key)) order.set(key, order.size);
  }
  return fullGroups
    .filter((group) => {
      if (!order.has(group.key)) return false;
      if (route !== "heroes" || filter === "all") return true;
      const summary = resourceGroupSummary(group);
      return filter === "applied"
        ? summary.applied > 0
        : filter === "has-mod"
          ? summary.mods > 0
          : summary.mods === 0;
    })
    .sort((a, b) => order.get(a.key)! - order.get(b.key)!);
}
export function bytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 ** 2).toFixed(1)} MB`;
}
export function errorText(e: unknown) {
  return e instanceof Error
    ? e.message
    : typeof e === "string"
      ? e
      : JSON.stringify(e);
}
