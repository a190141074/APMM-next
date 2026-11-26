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
beforeEach(() => {
  state.effects = [];
  state.task = null;
  state.invalidate.mockClear();
});
describe("关闭窗口后的导入会话刷新", () => {
  it("任务运行中不误刷新，完成或取消时使会话列表失效", async () => {
    useTasks();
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
    state.task!({ ...task, revision: 2, status: "completed" });
    expect(state.invalidate).toHaveBeenCalledWith({
      queryKey: ["import-sessions"],
    });
    state.invalidate.mockClear();
    state.task!({ ...task, revision: 3, status: "cancelled" });
    expect(state.invalidate).toHaveBeenCalledWith({
      queryKey: ["import-sessions"],
    });
    for (const dispose of disposers) dispose?.();
  });
});
