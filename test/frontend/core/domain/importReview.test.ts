import { describe, expect, it } from "vitest";
import { reviewRows, sessionSummary } from "../../../../src-ui/core/domain/importReview";

describe("导入审查优先级", () => {
  it("先处理失败和待恢复，再显示待归属、冲突、新项和重复，保持同级顺序", () => {
    const rows = [
      { id: "duplicate", status: "duplicate" },
      { id: "new-a", status: "new", meta: { sectionKey: "busts" } },
      { id: "unknown", status: "new", meta: { sectionKey: "temporary" } },
      { id: "conflict", status: "conflict" },
      { id: "failed", status: "error" },
      { id: "resume", phase: "interrupted", status: "new" },
      { id: "new-b", status: "new", meta: { sectionKey: "busts" } },
    ];
    expect(reviewRows(rows, "all").map((row) => row.id)).toEqual([
      "failed", "resume", "unknown", "conflict", "new-a", "new-b", "duplicate",
    ]);
    expect(rows[0].id).toBe("duplicate");
    expect(reviewRows(rows, "attention").map((row) => row.id)).toEqual([
      "failed", "resume", "unknown", "conflict",
    ]);
  });
  it("已入库但未应用计为成功附提示，重复计为跳过，逐项失败保留原因", () => {
    const summary = sessionSummary([
      { selected: true, phase: "completed", result: { ok: true, duplicate: false, file: "a.png", applyError: "游戏占用" } },
      { selected: true, phase: "completed", result: { ok: true, duplicate: true, file: "b.png" } },
      { selected: true, phase: "failed", result: { ok: false, file: "c.png", reason: "内容已改变" } },
      { selected: false, phase: "review" },
    ]);
    expect(summary).toEqual({ success: 1, skipped: 2, failed: 1, paths: [], errors: ["c.png：内容已改变"], warnings: ["a.png：已入库、未应用：游戏占用"] });
  });
});
