import { describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { createWorkspaceSync } from "../../../../src-ui/core/domain/workspaceSync";
import { acceptWorkspaceSnapshot } from "../../../../src-ui/core/domain/workspace";
import type { ResourceRecord } from "../../../../src-ui/core/ipc/generated/ResourceRecord";
import type { WorkspaceSnapshot } from "../../../../src-ui/core/ipc/generated/WorkspaceSnapshot";
import type { WorkspaceDelta } from "../../../../src-ui/core/ipc/generated/WorkspaceDelta";

const row = (key: string, activeHash: string | null = null) =>
  ({ key, activeHash, files: [] }) as unknown as ResourceRecord;
const snapshot = (revision = 1) =>
  ({ revision, resources: [row("a"), row("b")] }) as WorkspaceSnapshot;
const delta = (baseRevision = 1, activeHash = "mod"): WorkspaceDelta => ({
  baseRevision,
  revision: baseRevision + 1,
  resources: [row("a", activeHash)],
  removedKeys: [],
  fullRefresh: false,
});
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function harness(
  initial: WorkspaceSnapshot | undefined,
  fetch: () => Promise<WorkspaceSnapshot>,
) {
  const client = new QueryClient({
    defaultOptions: {
      queries: {
        gcTime: Infinity,
        retry: false,
        structuralSharing: (old, next) =>
          acceptWorkspaceSnapshot(
            old as WorkspaceSnapshot | undefined,
            next as WorkspaceSnapshot,
          ),
      },
    },
  });
  if (initial) client.setQueryData(["workspace"], initial);
  const refresh = vi.fn(async () => {
    const next = await fetch();
    client.setQueryData(["workspace"], next);
  });
  const sync = createWorkspaceSync({
    read: () => client.getQueryData<WorkspaceSnapshot>(["workspace"]),
    write: (next) => client.setQueryData(["workspace"], next),
    refresh,
  });
  return {
    sync,
    refresh,
    current: () => client.getQueryData<WorkspaceSnapshot>(["workspace"]),
  };
}

describe("应用响应与工作区事件协作", () => {
  it("事件和响应重复送达不重取快照且不替换未改行", async () => {
    const h = harness(snapshot(), async () => {
      throw new Error("不应刷新");
    });
    const before = h.current()!;
    await h.sync.accept(delta());
    const committed = h.current();
    await h.sync.accept(structuredClone(delta()));
    expect(h.current()).toBe(committed);
    expect(h.current()?.resources[0].activeHash).toBe("mod");
    expect(h.current()?.resources[1]).toBe(before.resources[1]);
    expect(before.resources[0].activeHash).toBe(null);
    expect(h.refresh).not.toHaveBeenCalled();
  });

  it("缺失基线的事件和响应合并补取，不发起重复全量查询", async () => {
    const gate = deferred();
    const h = harness(undefined, async () => {
      await gate.promise;
      return snapshot(2);
    });
    const event = h.sync.accept(delta());
    const response = h.sync.accept(delta());
    await Promise.resolve();
    expect(h.refresh).toHaveBeenCalledTimes(1);
    gate.resolve();
    await Promise.all([event, response]);
    expect(h.current()?.revision).toBe(2);
    expect(h.refresh).toHaveBeenCalledTimes(1);
  });

  it("并发提交和迟到快照不能覆盖已经展示的新修订", async () => {
    const gate = deferred();
    const h = harness(snapshot(), async () => {
      await gate.promise;
      return snapshot(2);
    });
    const gap = h.sync.accept(delta(2, "latest"));
    await Promise.resolve();
    await h.sync.accept(delta(1, "first"));
    await h.sync.accept(delta(2, "latest"));
    const newest = h.current();
    gate.resolve();
    await gap;
    expect(h.current()).toBe(newest);
    expect(h.current()?.revision).toBe(3);
    expect(h.current()?.resources[0].activeHash).toBe("latest");
    await h.sync.accept(delta(1, "late"));
    expect(h.current()).toBe(newest);
  });

  it("已有查询早于提交且仍有版本缺口时再取一次", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(snapshot(1))
      .mockResolvedValueOnce(snapshot(2));
    const h = harness(undefined, fetch);
    await h.sync.accept(delta(2));
    expect(h.refresh).toHaveBeenCalledTimes(2);
    expect(h.current()?.revision).toBe(3);
  });

  it("null 返回不能复用此前开始的查询，后续未知提交共享补取", async () => {
    const gate = deferred();
    let calls = 0;
    const h = harness(snapshot(), async () => {
      calls += 1;
      if (calls === 1) {
        await gate.promise;
        return snapshot(2);
      }
      return snapshot(3);
    });
    const beforeCommit = h.sync.accept({ ...delta(), fullRefresh: true });
    await Promise.resolve();
    const firstCommit = h.sync.accept(null);
    const secondCommit = h.sync.accept(null);
    gate.resolve();
    await Promise.all([beforeCommit, firstCommit, secondCommit]);
    expect(h.refresh).toHaveBeenCalledTimes(2);
    expect(h.current()?.revision).toBe(3);
  });

  it("刷新失败不猜测应用状态，并允许下次成功补取", async () => {
    const fetch = vi
      .fn()
      .mockRejectedValueOnce(new Error("离线"))
      .mockResolvedValueOnce(snapshot(2));
    const h = harness(snapshot(), fetch);
    const before = h.current();
    await expect(h.sync.accept(null)).rejects.toThrow("离线");
    expect(h.current()).toBe(before);
    await h.sync.accept(null);
    expect(h.current()?.revision).toBe(2);
  });

  it("完整快照保留相同行和候选引用，旧修订不能回退", () => {
    const before = snapshot();
    const next = structuredClone(before);
    next.revision = 2;
    next.resources[0].activeHash = "mod";
    const shared = acceptWorkspaceSnapshot(before, next);
    expect(shared.resources[0]).not.toBe(before.resources[0]);
    expect(shared.resources[0].files).toBe(before.resources[0].files);
    expect(shared.resources[1]).toBe(before.resources[1]);
    expect(acceptWorkspaceSnapshot(shared, snapshot())).toBe(shared);
    expect(acceptWorkspaceSnapshot(shared, structuredClone(shared))).toBe(
      shared,
    );
  });
});
