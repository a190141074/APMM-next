// 使用真实服务、hook 和 QueryClient，仅替换传输边界，不写入真实游戏目录。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { QueryClient, QueryClientProvider, QueryObserver } from "@tanstack/react-query";
import type { ResourceRecord } from "../../../../src-ui/core/ipc/generated/ResourceRecord";
import type { ResourceAction } from "../../../../src-ui/core/ipc/generated/ResourceAction";
import type { WorkspaceSnapshot } from "../../../../src-ui/core/ipc/generated/WorkspaceSnapshot";
import type { WorkspaceDelta } from "../../../../src-ui/core/ipc/generated/WorkspaceDelta";
import { IPC } from "../../../../src-ui/core/ipc/commands";
import { acceptWorkspaceSnapshot } from "../../../../src-ui/core/domain/workspace";

const { invoke } = vi.hoisted(() => ({ invoke: vi.fn() }));
vi.mock("../../../../src-ui/core/ipc/transport", () => ({
  native: true,
  invoke,
  listen: vi.fn(async () => () => {}),
  fileDrop: vi.fn(),
  pickDirectory: vi.fn(),
  pickFiles: vi.fn(),
  saveFile: vi.fn(),
  imageUrl: vi.fn(),
  windowAction: vi.fn(),
}));
vi.mock("../../../../src-ui/core/ipc/mock", () => ({ mockCall: vi.fn() }));
vi.mock("../../../../src-ui/core/ipc/mockTasks", () => ({ listenMockTasks: vi.fn() }));
vi.mock("../../../../src-ui/core/services/diagnostics", () => ({ reportFrontendError: vi.fn() }));
import { appService, resourceApplyState } from "../../../../src-ui/core/services/app";
import { useActions } from "../../../../src-ui/hooks/useApp";

const item = (
  canonical: string,
  hash: string | null = "mod",
): ResourceAction => ({
  entityId: "101",
  section: "card",
  canonical,
  hash,
});
const row = (key: string, activeHash: string | null = null) =>
  ({ key: "card/" + key, activeHash, files: [] }) as unknown as ResourceRecord;
let revision = 10;
function setup() {
  revision += 10;
  const base = {
    revision,
    resources: [row("a"), row("b")],
  } as WorkspaceSnapshot;
  const client = new QueryClient({
    defaultOptions: {
      queries: {
        retry: false,
        gcTime: Infinity,
        structuralSharing: (old, next) =>
          acceptWorkspaceSnapshot(
            old as WorkspaceSnapshot | undefined,
            next as WorkspaceSnapshot,
          ),
      },
    },
  });
  client.setQueryData(["workspace"], base);
  const actions = () => {
    let captured!: ReturnType<typeof useActions>;
    function Probe() {
      captured = useActions();
      return null;
    }
    renderToString(
      createElement(QueryClientProvider, { client }, createElement(Probe)),
    );
    return captured;
  };
  const current = () => client.getQueryData<WorkspaceSnapshot>(["workspace"])!;
  const update = (canonical: string, step = 1): WorkspaceDelta => ({
    baseRevision: base.revision + step - 1,
    revision: base.revision + step,
    resources: [row(canonical, "mod")],
    removedKeys: [],
    fullRefresh: false,
  });
  return { base, client, actions, current, update };
}
const commands = () => invoke.mock.calls.map(([command]) => command);

beforeEach(() => {
  invoke.mockReset();
});
describe("真实前端应用链路", () => {
  it("提交后替换在途快照时不把主动取消暴露为读取失败", async () => {
    const h = setup();
    const errors: unknown[] = [];
    const observer = new QueryObserver(h.client, {
      queryKey: ["workspace"],
      queryFn: appService.snapshot,
      staleTime: Infinity,
    });
    const stop = observer.subscribe((state) => {
      if (state.isError) errors.push(state.error);
    });
    let finishOld!: (value: WorkspaceSnapshot) => void;
    const oldRequest = h.client.fetchQuery({
      queryKey: ["workspace"],
      queryFn: () => new Promise<WorkspaceSnapshot>((resolve) => {
        finishOld = resolve;
      }),
      staleTime: 0,
    }).catch(() => undefined);
    try {
      invoke.mockResolvedValueOnce(null).mockResolvedValueOnce({
        ...h.base,
        revision: h.base.revision + 1,
        resources: [row("a", "mod"), row("b")],
      });
      expect(await h.actions().applyResources([item("a")])).toBe(true);
      finishOld(h.base);
      await oldRequest;
      expect(h.current().resources[0].activeHash).toBe("mod");
      expect(errors).toEqual([]);
    } finally {
      stop();
    }
  });

  it("应用成功直接接增量，不刷新 workspace 或 tasks，也不提前改应用状态", async () => {
    const h = setup();
    let finish!: (delta: WorkspaceDelta) => void;
    invoke.mockImplementation(
      () =>
        new Promise<WorkspaceDelta>((resolve) => {
          finish = resolve;
        }),
    );
    const applying = h.actions().applyResources([item("a")]);
    expect(resourceApplyState.getSnapshot().pendingTargets).toEqual({
      "card/a": "mod",
    });
    expect(h.current().resources[0].activeHash).toBe(null);
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
    finish(h.update("a"));
    expect(await applying).toBe(true);
    expect(h.current().resources[0].activeHash).toBe("mod");
    expect(commands()).toEqual([IPC.resources_apply]);
    expect(resourceApplyState.getSnapshot().pending).toBe(0);
  });

  it("列表、详情和直接服务调用共用锁，其他资源仍按顺序提交", async () => {
    const h = setup();
    let finish!: (delta: WorkspaceDelta) => void;
    invoke
      .mockImplementationOnce(
        () =>
          new Promise<WorkspaceDelta>((resolve) => {
            finish = resolve;
          }),
      )
      .mockResolvedValueOnce(h.update("b", 2));
    const first = h.actions().applyResources([item("a")]);
    expect(await h.actions().applyResources([item("a", null)])).toBe(false);
    await expect(appService.apply([item("a", "different")])).rejects.toThrow(
      "正在应用",
    );
    const second = h.actions().applyResources([item("b")]);
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(1));
    finish(h.update("a"));
    expect(await first).toBe(true);
    expect(await second).toBe(true);
    expect(commands()).toEqual([IPC.resources_apply, IPC.resources_apply]);
    expect(h.current().revision).toBe(h.base.revision + 2);
    expect(h.current().resources.map((record) => record.activeHash)).toEqual([
      "mod",
      "mod",
    ]);
    expect(resourceApplyState.getSnapshot().pendingTargets).toEqual({});
  });

  it("缺少返回增量时只补取 workspace，不刷新任务列表", async () => {
    const h = setup();
    invoke
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        ...h.base,
        revision: h.base.revision + 1,
        resources: [row("a", "mod"), row("b")],
      });
    expect(await h.actions().applyResources([item("a")])).toBe(true);
    expect(commands()).toEqual([IPC.resources_apply, IPC.workspace_snapshot]);
    expect(h.current().resources[0].activeHash).toBe("mod");
  });

  it("提交失败不更新应用状态，释放共享锁后允许重试", async () => {
    const h = setup();
    invoke
      .mockRejectedValueOnce(new Error("内容校验失败"))
      .mockResolvedValueOnce(h.base);
    expect(await h.actions().applyResources([item("a")])).toBe(false);
    expect(h.current().resources[0].activeHash).toBe(null);
    expect(resourceApplyState.getSnapshot().pending).toBe(0);
    expect(commands()).toEqual([IPC.resources_apply, IPC.workspace_snapshot]);
    invoke.mockResolvedValueOnce(h.update("a"));
    expect(await h.actions().applyResources([item("a")])).toBe(true);
    expect(h.current().resources[0].activeHash).toBe("mod");
  });

  it("提交成功但回读失败仍报告提交成功，不用目标值伪造缓存", async () => {
    const h = setup();
    invoke
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error("快照读取失败"));
    expect(await h.actions().applyResources([item("a")])).toBe(true);
    expect(h.current().resources[0].activeHash).toBe(null);
    expect(resourceApplyState.getSnapshot().pendingTargets).toEqual({});
  });
});
