import { describe, expect, it, vi } from "vitest";
import type { ResourceRecord } from "../../../../src-ui/core/ipc/generated/ResourceRecord";
import {
  importCandidateGroups,
  importCandidateStatus,
  importSelectionDecision,
  refreshImportSelection,
  runImportConflictReview,
  type ImportConflictProgress,
  type ImportConflictRow,
} from "../../../../src-ui/core/domain/importConflicts";

const row = (
  id: string,
  extra: Partial<ImportConflictRow> = {},
): ImportConflictRow => ({
  id,
  status: "conflict",
  hash: id,
  meta: { entityId: "101", sectionKey: "portrait", canonical: "hero_101" },
  ...extra,
});
const resource = {
  key: "portrait/hero_101",
  entityId: "101",
  section: "portrait",
  canonical: "hero_101",
  files: [{ hash: "old", sourceName: "已有.png", path: "vault/old.png" }],
  activeHash: "old",
  disabled: false,
} as ResourceRecord;

describe("导入候选身份和选择决定", () => {
  it("同槽不同摘要是合法候选，保留已有和本次候选的独立身份", () => {
    const rows = [row("first"), row("second")];
    const groups = importCandidateGroups(rows, [resource]);
    expect(groups).toHaveLength(1);
    expect(groups[0].resource).toBe(resource);
    expect(groups[0].rows.map((r) => r.id)).toEqual(["first", "second"]);
    expect(rows.map(importCandidateStatus)).toEqual([
      "同槽新候选（可导入）",
      "同槽新候选（可导入）",
    ]);
    expect(rows.every((r) => r.status === "conflict")).toBe(true);
  });
  it("错误、重复和上次失败分别保留真实原因，不被同槽候选提示覆盖", () => {
    expect(
      importCandidateStatus(row("bad", { status: "error", error: "摘要不符" })),
    ).toBe("无法导入");
    expect(
      importCandidateStatus(
        row("dup", { status: "duplicate", conflict: true }),
      ),
    ).toBe("相同文件（重复）");
    expect(
      importCandidateStatus(
        row("failed", {
          phase: "failed",
          result: { ok: false, reason: "源文件变化" },
        }),
      ),
    ).toBe("处理未完成");
  });
  it("实体不同和未归属条目不能因为同名而合并或关联错误资源", () => {
    const rows = [
      row("a"),
      row("b", {
        meta: {
          entityId: "102",
          sectionKey: "portrait",
          canonical: "hero_101",
        },
      }),
      row("c", { meta: { sectionKey: "temporary" } }),
      row("d", { meta: { sectionKey: "temporary" } }),
    ];
    const groups = importCandidateGroups(rows, [resource]);
    expect(groups).toHaveLength(4);
    expect(groups[1].resource).toBeUndefined();
    expect(groups[2].key).not.toBe(groups[3].key);
  });
  it("明确目标决定完整槽位身份，不能仍按旧归属移除其他项", () => {
    const moved = row("moved", {
      target: { heroId: "102", sectionKey: "portrait", canonical: "hero_102" },
    });
    const next = importSelectionDecision(
      [row("a"), moved],
      new Set(["a", "moved"]),
      "moved",
      "choose",
    );
    expect([...next]).toEqual(["a", "moved"]);
  });
  it("从本次选择移除只影响精确条目，保留其他槽、隐藏项和完成项", () => {
    const selected = new Set(["a", "b", "completed", "hidden"]);
    const next = importSelectionDecision(
      [row("a"), row("b"), row("completed", { phase: "completed" })],
      selected,
      "a",
      "remove",
    );
    expect([...next]).toEqual(["b", "completed", "hidden"]);
    expect(selected.has("a")).toBe(true);
  });
  it("仅采用当前项只排除同槽的待处理候选，已完成决定不可变", () => {
    const rows = [
      row("a"),
      row("b"),
      row("done", { phase: "completed" }),
      row("other", {
        meta: { entityId: "102", sectionKey: "portrait", canonical: "other" },
      }),
    ];
    expect([
      ...importSelectionDecision(
        rows,
        new Set(rows.map((r) => r.id)),
        "b",
        "choose",
      ),
    ]).toEqual(["done", "other", "b"]);
    expect(() =>
      importSelectionDecision(rows, new Set(), "done", "remove"),
    ).toThrow("已完成");
  });
  it("不能将损坏或重复项强制选为采用项，但可以移除已选错误项", () => {
    const rows = [
      row("bad", { status: "error" }),
      row("dup", { status: "duplicate" }),
    ];
    for (const item of rows)
      expect(() =>
        importSelectionDecision(rows, new Set(), item.id, "choose"),
      ).toThrow("错误或重复");
    expect(
      importSelectionDecision(rows, new Set(["bad", "dup"]), "bad", "remove"),
    ).toEqual(new Set(["dup"]));
  });
});

describe("决定保存和刷新确认", () => {
  it("旧式导入只在重新预检成功后应用新的选择集合", async () => {
    let refreshed!: () => void;
    const refresh = new Promise<void>((resolve) => {
      refreshed = resolve;
    });
    const select = vi.fn();
    const operation = refreshImportSelection(
      new Set(["chosen"]),
      () => refresh,
      select,
    );

    expect(select).not.toHaveBeenCalled();
    refreshed();
    await operation;

    expect(select).toHaveBeenCalledWith(new Set(["chosen"]));
  });
  it("旧式导入预检失败时保留原选择", async () => {
    const select = vi.fn();

    await expect(
      refreshImportSelection(new Set(["chosen"]), async () => {
        throw Error("来源已变化");
      }, select),
    ).rejects.toThrow("来源已变化");

    expect(select).not.toHaveBeenCalled();
  });
  it("后端保存及真实刷新都结束前保持 pending，不乐观发布选择", async () => {
    let saved!: () => void;
    let refreshed!: () => void;
    const savedPromise = new Promise<void>((resolve) => {
      saved = resolve;
    });
    const refreshPromise = new Promise<void>((resolve) => {
      refreshed = resolve;
    });
    const progress: ImportConflictProgress[] = [];
    const select = vi.fn();
    const operation = runImportConflictReview(
      new Set(["b"]),
      select,
      async () => {
        await savedPromise;
        await refreshPromise;
      },
      (value) => progress.push(value),
    );
    expect(progress.map((p) => p.phase)).toEqual(["pending"]);
    saved();
    await Promise.resolve();
    await Promise.resolve();
    expect(progress.map((p) => p.phase)).toEqual(["pending"]);
    refreshed();
    await operation;
    expect(progress.map((p) => p.phase)).toEqual(["pending", "reviewed"]);
    expect(select).not.toHaveBeenCalled();
  });
  it.each(["预检失败：来源变化", "刷新失败：工作区不可用"])(
    "失败保留原因和原选择：%s",
    async (reason) => {
      const original = new Set(["a", "b"]);
      const progress: ImportConflictProgress[] = [];
      const select = vi.fn();
      await runImportConflictReview(
        new Set(["b"]),
        select,
        async () => {
          throw Error(reason);
        },
        (value) => progress.push(value),
      );
      expect(progress.map((p) => p.phase)).toEqual(["pending", "failed"]);
      expect(progress[1].message).toBe(reason);
      expect(original).toEqual(new Set(["a", "b"]));
      expect(select).not.toHaveBeenCalled();
    },
  );
  it("未接入父层预检时只更新草稿，不能提示已解决", async () => {
    const select = vi.fn();
    const progress: ImportConflictProgress[] = [];
    await runImportConflictReview(new Set(["b"]), select, undefined, (value) =>
      progress.push(value),
    );
    expect(select).toHaveBeenCalledWith(new Set(["b"]));
    expect(progress.at(-1)?.phase).toBe("draft");
    expect(progress.at(-1)?.message).toContain("尚未重新预检");
  });
});
