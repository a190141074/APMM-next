// Modified by OpenAI — 2026-12-09
// 查重审查只消费后台结果，清理前再次读取保护状态，不拥有候选权威数据。
import type { SimilarityPage } from "../../core/ipc/generated/SimilarityPage";
import type { SimilarityCandidate } from "../../core/ipc/generated/SimilarityCandidate";
import type { TaskSnapshot } from "../../core/ipc/generated/TaskSnapshot";
import { IPC } from "../../core/ipc/commands";

type ReviewApi = {
  command: (name: string, args: Record<string, unknown>) => Promise<unknown>;
  task: (
    kind: string,
    title: string,
    args: Record<string, unknown>,
  ) => Promise<string>;
  waitTask: (id: string, signal?: AbortSignal) => Promise<TaskSnapshot>;
};
export type RemovalReview = {
  scanId: string;
  threshold: number;
  candidates: SimilarityCandidate[];
};
export type CleanSummary = {
  removedIds: string[];
  errors: { id: string; reason: string }[];
  warnings?: { id: string; reason: string }[];
  notProcessed: string[];
};
export const PAGE_SIZE = 50;

export function recentSimilarityScan(tasks: TaskSnapshot[] = []) {
  return tasks
    .filter((task) => task.kind === "candidate-similarity-scan")
    .sort((left, right) => right.id.localeCompare(left.id))[0];
}
export function scanIdFrom(task: TaskSnapshot | undefined): string | null {
  const result = task?.result;
  return result &&
    typeof result === "object" &&
    "scanId" in result &&
    typeof result.scanId === "string"
    ? result.scanId
    : null;
}
/** 阈值和分页只读取已有扫描，不重新识别图片。 */
export async function similarityPage(
  api: Pick<ReviewApi, "command">,
  scanId: string,
  threshold: number,
  offset: number,
) {
  return api.command(IPC.candidate_similarity_results, {
    scanId,
    threshold,
    offset,
    limit: PAGE_SIZE,
  }) as Promise<SimilarityPage>;
}
/** 每组至少留下一个可用的候选；参考图不计入可清理候选，也不能被勾选。 */
export function selectedForRemoval(
  page: SimilarityPage,
  selected: ReadonlySet<string>,
) {
  const items: SimilarityCandidate[] = [];
  for (const group of page.groups) {
    const candidates = group.candidates.filter(
      (item) => item.kind !== "reference",
    );
    const chosen = candidates.filter((item) => selected.has(item.id));
    for (const item of group.candidates) {
      if (!selected.has(item.id)) continue;
      if (item.kind === "reference") throw new Error("参考图片不能移入回收站");
      if (item.protectedReasons.length)
        throw new Error(
          item.sourceName + "：" + item.protectedReasons.join("、"),
        );
    }
    if (chosen.length && chosen.length >= candidates.length)
      throw new Error("每组至少保留一份候选");
    items.push(...chosen);
  }
  if (items.length !== selected.size)
    throw new Error("所选候选已变化，请重新选择");
  return items;
}
/** 确认框使用当前保护结果，不使用打开窗口时的旧状态。 */
export async function prepareRemoval(
  api: Pick<ReviewApi, "command">,
  scanId: string,
  threshold: number,
  offset: number,
  selected: ReadonlySet<string>,
): Promise<RemovalReview> {
  const current = await similarityPage(api, scanId, threshold, offset);
  const candidates = selectedForRemoval(current, selected);
  if (!candidates.length) throw new Error("请先选择要移入回收站的候选");
  return { scanId, threshold, candidates };
}
export async function removeReviewed(
  api: Pick<ReviewApi, "task" | "waitTask">,
  review: RemovalReview,
  signal?: AbortSignal,
) {
  const id = await api.task(
    "candidate-similarity-clean",
    "相似候选移入回收站",
    {
      scanId: review.scanId,
      threshold: review.threshold,
      candidateIds: review.candidates.map((item) => item.id),
    },
  );
  return api.waitTask(id, signal);
}
export function cleanSummary(result: unknown): CleanSummary {
  if (!result || typeof result !== "object")
    throw new Error("清理任务未返回可核对结果，请查看任务中心");
  const value = result as Partial<CleanSummary>;
  const warnings = value.warnings === undefined ? [] : value.warnings;
  if (
    !Array.isArray(value.removedIds) ||
    !value.removedIds.every((id) => typeof id === "string") ||
    !Array.isArray(value.notProcessed) ||
    !value.notProcessed.every((id) => typeof id === "string") ||
    !Array.isArray(value.errors) ||
    !value.errors.every(
      (error) =>
        error &&
        typeof error.id === "string" &&
        typeof error.reason === "string",
    ) ||
    !Array.isArray(warnings) ||
    !warnings.every(
      (warning) =>
        warning &&
        typeof warning.id === "string" &&
        typeof warning.reason === "string",
    )
  ) {
    throw new Error("清理结果格式无效，请查看任务中心");
  }
  return {
    removedIds: value.removedIds,
    errors: value.errors,
    warnings,
    notProcessed: value.notProcessed,
  };
}
export function cleanMessage(result: CleanSummary) {
  const warnings = result.warnings ?? [];
  const counts =
    "已移入回收站 " +
    result.removedIds.length +
    " 项 · 失败 " +
    result.errors.length +
    " 项 · 未处理 " +
    result.notProcessed.length +
    " 项 · 收尾警告 " +
    warnings.length +
    " 项";
  return [
    counts,
    ...result.errors.map((error) => error.id + "：" + error.reason),
    ...warnings.map(
      (warning) => warning.id + "（收尾警告）：" + warning.reason,
    ),
  ].join("；");
}
/** 预检失败没有逐项结果时保留具体原因；成功终态仍必须提供可核对的回收事实。 */
export function cleanTaskMessage(task: TaskSnapshot): string {
  if (task.result == null && task.status !== "completed")
    return task.message || "清理未完成，请查看任务中心。";
  return (
    cleanMessage(cleanSummary(task.result)) +
    (task.status === "completed" ? "" : "；任务状态：" + task.message)
  );
}
