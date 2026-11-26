// 明细沿用后端状态和完整资源身份；同槽不同摘要是合法候选，不推断游戏应用状态。
import type { ResourceRecord } from "../ipc/generated/ResourceRecord";

export type ImportConflictRow = {
  id: string;
  status?: string;
  phase?: string;
  conflict?: boolean;
  hash?: string;
  path?: string;
  error?: string;
  sourceName?: string;
  sectionKey?: string;
  canonical?: string;
  entityId?: string;
  target?: Record<string, unknown> | null;
  meta?: {
    entityId?: string;
    sectionKey?: string;
    canonical?: string;
    sourceName?: string;
    hash?: string;
  };
  result?: { ok?: boolean; reason?: string; applyError?: string } | null;
};
export type ImportCandidateGroup = {
  key: string;
  entityId: string;
  section: string;
  canonical: string;
  resource?: ResourceRecord;
  rows: ImportConflictRow[];
};

export function importCandidateIdentity(row: ImportConflictRow) {
  const meta = row.meta || row;
  const target = row.target;
  const temporary = target?.temporary === true;
  const entityId = String(target?.heroId ?? meta.entityId ?? "");
  const section = temporary
    ? "temporary"
    : String(target?.sectionKey ?? meta.sectionKey ?? "");
  const canonical = String(target?.canonical ?? meta.canonical ?? "");
  // 未归属或损坏来源不能因为空字段相同而被合并成同一槽位。
  const key =
    !section || section === "temporary" || !canonical
      ? JSON.stringify(["unassigned", row.id])
      : JSON.stringify([entityId, section, canonical]);
  return { key, entityId, section, canonical };
}

export function importCandidateGroups(
  rows: ImportConflictRow[],
  resources: ResourceRecord[],
): ImportCandidateGroup[] {
  const groups = new Map<string, ImportCandidateGroup>();
  const known = new Map(
    resources.map((resource) => [
      JSON.stringify([resource.entityId, resource.section, resource.canonical]),
      resource,
    ]),
  );
  const bySlot = new Map(
    resources.map((resource) => [
      JSON.stringify([resource.section, resource.canonical]),
      resource,
    ]),
  );
  for (const row of rows) {
    const identity = importCandidateIdentity(row);
    let group = groups.get(identity.key);
    if (!group) {
      const resource = identity.entityId
        ? known.get(identity.key)
        : bySlot.get(JSON.stringify([identity.section, identity.canonical]));
      group = { ...identity, resource, rows: [] };
      groups.set(identity.key, group);
    }
    group.rows.push(row);
  }
  return [...groups.values()];
}

export function importCandidateStatus(row: ImportConflictRow): string {
  if (row.phase === "completed") return "已完成";
  if (row.status === "error") return "无法导入";
  if (
    row.phase === "failed" ||
    row.phase === "interrupted" ||
    row.result?.ok === false
  )
    return "处理未完成";
  if (row.status === "duplicate") return "相同文件（重复）";
  if (row.conflict || row.status === "conflict") return "同槽新候选（可导入）";
  return "可导入候选";
}

export function importSelectionDecision(
  rows: ImportConflictRow[],
  selected: ReadonlySet<string>,
  id: string,
  action: "remove" | "choose",
): Set<string> {
  const row = rows.find((item) => item.id === id);
  if (!row) throw Error("该条目已不在当前预检中，请重新预检");
  if (row.phase === "completed") throw Error("已完成条目不能修改本次决定");
  const next = new Set(selected);
  if (action === "remove") {
    next.delete(id);
    return next;
  }
  if (row.status === "error" || row.status === "duplicate")
    throw Error("请先处理错误或重复，再选择本次采用项");
  const key = importCandidateIdentity(row).key;
  for (const item of rows) {
    if (item.phase !== "completed" && importCandidateIdentity(item).key === key)
      next.delete(item.id);
  }
  next.add(id);
  return next;
}

export type ImportConflictProgress = {
  phase: "idle" | "pending" | "reviewed" | "draft" | "failed";
  message: string;
};
export const idleImportConflict: ImportConflictProgress = {
  phase: "idle",
  message: "",
};

/** 旧式导入在重新预检成功后才提交选择，失败时保留界面当前选择。 */
export async function refreshImportSelection(
  selection: Set<string>,
  refresh: () => Promise<void>,
  onSelect: (next: Set<string>) => void,
): Promise<void> {
  await refresh();
  onSelect(new Set(selection));
}

/** onReview 只有在后端返回且界面刷新成功后才应 resolve；失败不能发布已解决状态。 */
export async function runImportConflictReview(
  selection: Set<string>,
  onSelect: (next: Set<string>) => void,
  onReview: ((next: Set<string>) => Promise<void>) | undefined,
  progress: (state: ImportConflictProgress) => void,
): Promise<void> {
  progress({ phase: "pending", message: "正在保存本次决定并重新预检…" });
  try {
    if (onReview) {
      await onReview(selection);
      progress({
        phase: "reviewed",
        message: "审查已保存并重新预检，请核对以下当前结果。",
      });
    } else {
      onSelect(selection);
      progress({
        phase: "draft",
        message: "本次选择已调整，尚未重新预检。请在导入前重新分析。",
      });
    }
  } catch (error) {
    progress({
      phase: "failed",
      message: error instanceof Error ? error.message : String(error),
    });
  }
}
