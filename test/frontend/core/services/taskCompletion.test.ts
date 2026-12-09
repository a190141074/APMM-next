// Modified by OpenAI - 2026-12-09
// 只读查重终态不能触发完整资源刷新，清理仅补齐尚未收到的槽位版本。
import { describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { syncTaskCompletion } from "../../../../src-ui/core/services/taskCompletion";
import type { TaskSnapshot } from "../../../../src-ui/core/ipc/generated/TaskSnapshot";

function task(kind: string): TaskSnapshot {
  return { id: kind, kind, title: kind, status: "completed", phase: "done", message: "", done: 1, total: 1, speed: null, revision: 3, canCancel: false, canRetry: false, result: null };
}
describe("相似查重的刷新边界", () => {
  it("扫描终态不失效工作区", async () => {
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    await syncTaskCompletion(client, task("candidate-similarity-scan"));
    expect(invalidate).not.toHaveBeenCalled();
  });
  it("清理增量已经接收时只失效回收记录", async () => {
    const client = new QueryClient();
    client.setQueryData(["workspace"], { revision: 20 });
    const invalidate = vi.spyOn(client, "invalidateQueries");
    await syncTaskCompletion(client, { ...task("candidate-similarity-clean"), workspaceRevision: 20 });
    expect(invalidate.mock.calls.map(([options]) => options?.queryKey)).toEqual([["candidate_trash_list"]]);
  });
});
