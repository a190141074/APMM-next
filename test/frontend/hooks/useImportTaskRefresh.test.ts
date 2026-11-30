// 导入窗口关闭后，任务终态仍应刷新资源维护中的会话列表。
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TaskSnapshot } from "../../../src-ui/core/ipc/generated/TaskSnapshot";
const state = vi.hoisted(() => ({
  effects: [] as Array<() => void | (() => void)>,
  task: null as null | ((task: TaskSnapshot) => void),
  invalidate: vi.fn(async () => {}),
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useEffect: (effect: () => void | (() => void)) => {
    state.effects.push(effect);
  },
}));
vi.mock("@tanstack/react-query", () => ({
  useQuery: () => ({ data: [] }),
  useQueryClient: () => ({
    invalidateQueries: state.invalidate,
    setQueryData: vi.fn(),
  }),
}));
vi.mock("../../../src-ui/core/services/app", () => ({
  appService: {
    tasks: vi.fn(),
    listenWorkspace: async () => () => {},
    listenWorkspaceDelta: async () => () => {},
    listenTasks: async (handler: (task: TaskSnapshot) => void) => {
      state.task = handler;
      return () => {};
    },
  },
  resourceApplyState: {},
}));
import { useTasks } from "../../../src-ui/hooks/useApp";
import { syncTaskCompletion } from "../../../src-ui/core/services/taskCompletion";
import type { QueryClient } from "@tanstack/react-query";
beforeEach(() => {
  state.effects = [];
  state.task = null;
  state.invalidate.mockClear();
});
describe("关闭窗口后的导入会话刷新", () => {
  it.each([
    ["images-import", 8, 8, 0],
    ["images-import", 8, 9, 0],
    ["images-import", 8, 7, 1],
    ["images-import", undefined, 9, 1],
    ["images-import", 8, undefined, 1],
    ["scan", 8, 9, 1],
  ] as const)(
    "任务 %s 回执 %s、缓存 %s 时只补取必要快照",
    async (kind, workspaceRevision, cached, count) => {
      const invalidateQueries = vi.fn(async () => {});
      const client = {
        getQueryData: () =>
          cached === undefined ? undefined : { revision: cached },
        invalidateQueries,
      } as unknown as QueryClient;
      const task = {
        id: "operation",
        kind,
        revision: 4,
        status: "completed",
        workspaceRevision,
      } as TaskSnapshot;
      await Promise.all([
        syncTaskCompletion(client, task),
        syncTaskCompletion(client, task),
      ]);
      expect(invalidateQueries).toHaveBeenCalledTimes(count);
    },
  );
  it("任务运行中不误刷新，完成或取消时使会话列表失效", async () => {
    useTasks(true);
    const disposers = state.effects.map((effect) => effect());
    await Promise.resolve();
    state.invalidate.mockClear();
    const task = {
      id: "import",
      kind: "import-session",
      revision: 1,
      status: "running",
    } as TaskSnapshot;
    state.task!(task);
    expect(state.invalidate).not.toHaveBeenCalledWith({
      queryKey: ["import-sessions"],
    });
    const completed = { ...task, revision: 2, status: "completed" };
    state.task!(completed);
    state.task!(completed);
    expect(state.invalidate.mock.calls).toEqual([
      [{ queryKey: ["workspace"] }, { throwOnError: true }],
      [{ queryKey: ["import-sessions"] }, { throwOnError: true }],
    ]);
    state.invalidate.mockClear();
    state.task!({ ...task, revision: 3, status: "cancelled" });
    expect(state.invalidate).toHaveBeenCalledWith(
      { queryKey: ["import-sessions"] },
      { throwOnError: true },
    );
    for (const dispose of disposers) dispose?.();
  });
  it("页面读取任务列表不会再次订阅全局事件", () => {
    useTasks();
    for (const effect of state.effects) effect();
    expect(state.task).toBeNull();
  });
});
