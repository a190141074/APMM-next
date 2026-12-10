// 用首个完整清单区分旧历史和新结果，并验证已读状态能跨窗口和重启保留。
// Modified by OpenAI - 2026-12-10。自动预取不生成用户待办提醒。
import { describe, expect, it, vi } from "vitest";
import { createTaskAttention } from "../../../src-ui/hooks/useTaskAttention";
import type { TaskSnapshot } from "../../../src-ui/core/ipc/generated/TaskSnapshot";

function task(id: string, status = "completed"): TaskSnapshot {
  return { id, status } as TaskSnapshot;
}

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: vi.fn((key: string, value: string) => data.set(key, value)),
  };
}

describe("任务进程未读结果", () => {
  it("自动后台缓存的各类终态均不增加提醒，主动安装和手动缓存仍提醒", () => {
    const attention = createTaskAttention("library", [], memoryStorage());
    const backgrounds = ["completed", "failed", "cancelled", "paused", "interrupted"].map((status) => ({ ...task(status, status), kind: "apx-prefetch" }));
    expect(attention(backgrounds, false)).toBe(0);
    expect(attention([...backgrounds, { ...task("install"), kind: "apx-install" }, { ...task("manual-cache"), kind: "apx-cache" }], false)).toBe(2);
  });
  it("首次展示屏蔽旧历史，快速完成和失败各计一次，事件和轮询不重复提醒", () => {
    const storage = memoryStorage();
    const attention = createTaskAttention("library", ["old"], storage);
    expect(attention([task("old"), task("a", "running")], false)).toBe(0);
    const rows = [task("old"), task("a", "failed"), task("b")];
    expect(attention(rows, false)).toBe(2);
    expect(attention([...rows], false)).toBe(2);
    expect(storage.setItem).toHaveBeenCalledTimes(1);
    expect(attention(rows, true)).toBe(0);
    expect(attention(rows, false)).toBe(0);
  });

  it("重启后保留未查看的结果，查看中的后续终态直接已读，各库独立", () => {
    const storage = memoryStorage();
    const first = createTaskAttention("A", [], storage);
    expect(first([task("a", "running")], false)).toBe(0);
    const second = createTaskAttention("A", ["a"], storage);
    expect(second([task("a", "failed")], false)).toBe(1);
    expect(createTaskAttention("B", ["a"], storage)([task("a")], false)).toBe(
      0,
    );
    expect(second([task("a", "failed"), task("b", "paused")], true)).toBe(0);
    const third = createTaskAttention("A", ["a", "b"], storage);
    expect(third([task("a", "failed"), task("b", "paused")], false)).toBe(0);
  });

  it("首次列表和实时事件交错时，已完成的旧任务不因事件先到而变成未读", () => {
    const attention = createTaskAttention(
      "library",
      ["historic"],
      memoryStorage(),
    );
    expect(attention([task("new", "cancelled")], false)).toBe(1);
    expect(attention([task("new", "cancelled"), task("historic")], false)).toBe(
      1,
    );
  });

  it("本地已读数据损坏或无法保存时，仍可在本次会话查看和消除提醒", () => {
    const attention = createTaskAttention("library", ["old"], {
      getItem: () => "{",
      setItem: () => {
        throw Error("storage unavailable");
      },
    });
    const rows = [task("old"), task("new")];
    expect(attention(rows, false)).toBe(1);
    expect(attention(rows, true)).toBe(0);
    expect(attention(rows, false)).toBe(0);
  });
});
