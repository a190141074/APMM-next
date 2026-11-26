import type { ResourceAction } from "../ipc/generated/ResourceAction";
import type { ResourceRecord } from "../ipc/generated/ResourceRecord";
import type { PendingTargets } from "./resourceApply";
import { storageCategory } from "./resources";

type SelectionGroup = { key: string; resources: readonly ResourceRecord[] };

export type ResourceExportItem = {
  category: string;
  entityId: string;
  sectionKey: string;
  canonical: string;
  hash: string;
};

export function areCurrentResultsSelected(
  groups: readonly SelectionGroup[],
  selected: ReadonlySet<string>,
) {
  return groups.length > 0 && groups.every((group) => selected.has(group.key));
}

// 只切换当前结果的成员，跨筛选保留的选择不随全选或取消当前结果而丢失。
export function toggleCurrentResults(
  groups: readonly SelectionGroup[],
  selected: ReadonlySet<string>,
): Set<string> {
  const next = new Set(selected);
  const remove = areCurrentResultsSelected(groups, selected);
  for (const group of groups) {
    if (remove) next.delete(group.key);
    else next.add(group.key);
  }
  return next;
}

export function resourceSelection(
  groups: readonly SelectionGroup[],
  selected: ReadonlySet<string>,
  pendingTargets: PendingTargets,
) {
  const visibleKeys = new Set(groups.map((group) => group.key));
  const selectedGroups = groups.filter((group) => selected.has(group.key));
  const rows = selectedGroups.flatMap((group) => group.resources);
  // 与整组操作保持一致：组内任一部位待处理时整组跳过，不能拆开地块或鼠标配对。
  const pendingGroups = selectedGroups.filter((group) =>
    group.resources.some((row) => Object.hasOwn(pendingTargets, row.key)),
  );
  const pendingKeys = new Set(pendingGroups.map((group) => group.key));
  const availableRows = selectedGroups
    .filter((group) => !pendingKeys.has(group.key))
    .flatMap((group) => group.resources);
  const restoreItems: ResourceAction[] = availableRows
    .filter((row) => row.category !== "temporary")
    .map((row) => ({
      entityId: row.entityId,
      section: row.section,
      canonical: row.canonical,
      hash: null,
    }));
  const exportItems: ResourceExportItem[] = availableRows.flatMap((row) =>
    row.files.map((file) => ({
      category: storageCategory(row),
      entityId: row.entityId,
      sectionKey: row.section,
      canonical: row.canonical,
      hash: file.hash,
    })),
  );
  return {
    visibleGroupCount: groups.length,
    selectedGroupCount: selectedGroups.length,
    hiddenGroupCount: [...selected].filter((key) => !visibleKeys.has(key))
      .length,
    resourceCount: rows.length,
    fileCount: rows.reduce((count, row) => count + row.files.length, 0),
    pendingGroupCount: pendingGroups.length,
    temporaryResourceCount: rows.filter((row) => row.category === "temporary")
      .length,
    allVisibleSelected: areCurrentResultsSelected(groups, selected),
    restoreItems,
    exportItems,
  };
}

export type ResourceSelection = ReturnType<typeof resourceSelection>;
