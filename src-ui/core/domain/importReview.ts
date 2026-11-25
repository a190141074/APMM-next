// 导入审查的排序与逐项结果统计由纯函数集中维护，避免改变候选身份。
import type { Summary } from "./packageResults";
export type ReviewRow = { id: string; status?: string; phase?: string; meta?: { sectionKey?: string }; [key: string]: unknown };
export type SessionResultItem = { selected: boolean; phase: string; result?: { ok: boolean; duplicate?: boolean; file?: string; reason?: string; applyError?: string } | null };
function priority(row: ReviewRow): number {
  if (row.status === "error" || row.phase === "failed" || row.phase === "interrupted") return 0;
  if (row.meta?.sectionKey === "temporary" || row.status === "unmatched") return 1;
  if (row.status === "conflict") return 2;
  return row.status === "duplicate" ? 4 : 3;
}
/** 只调整展示顺序，稳定保留每项的原始身份与同级顺序。 */
export function reviewRows<T extends ReviewRow>(rows: T[], filter: "all" | "attention"): T[] {
  return rows.filter((row) => filter === "all" || priority(row) < 3).slice().sort((a, b) => priority(a) - priority(b));
}
/** 入库与应用分别结算；附属步骤失败不能把已经入库的字节误算为丢失。 */
export function sessionSummary(items: SessionResultItem[]): Summary & { warnings: string[] } {
  const total: Summary & { warnings: string[] } = { success: 0, skipped: 0, failed: 0, paths: [], errors: [], warnings: [] };
  for (const item of items) {
    if (!item.selected) { total.skipped++; continue; }
    const result = item.result;
    if (result?.ok) {
      if (result.duplicate) total.skipped++; else total.success++;
      if (result.applyError) total.warnings.push(`${result.file || "资源"}：已入库、未应用：${result.applyError}`);
    } else {
      total.failed++;
      total.errors.push(`${result?.file || "资源"}：${result?.reason || "尚未完成，可继续处理"}`);
    }
  }
  return total;
}
