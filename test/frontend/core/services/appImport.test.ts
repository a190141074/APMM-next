import { beforeEach, expect, it, vi } from "vitest";

const backend = vi.hoisted(() => ({ invoke: vi.fn(), listen: vi.fn() }));
vi.mock("../../../../src-ui/core/ipc/mock", () => ({
  demo: {},
  mockCall: vi.fn(),
}));
vi.mock("../../../../src-ui/core/ipc/transport", () => ({
  native: true,
  invoke: backend.invoke,
  fileDrop: vi.fn(),
  listen: backend.listen,
  pickDirectory: vi.fn(),
  pickFiles: vi.fn(),
  saveFile: vi.fn(),
  imageUrl: vi.fn(),
  windowAction: vi.fn(),
}));

import { appService } from "../../../../src-ui/core/services/app";

beforeEach(() => {
  vi.clearAllMocks();
  backend.invoke.mockImplementation(async (command: string) => {
    if (command === "task_execute") return "task-1";
    if (command === "tasks_list")
      return [{ id: "task-1", status: "completed", result: [] }];
    throw new Error("Unexpected command: " + command);
  });
});

it("等候已入队任务时收到终态事件就回报，不等下一次列表轮询", async () => {
  const off = vi.fn();
  const terminal = { id: "task-1", status: "completed", result: [] };
  let deliver!: () => void;
  backend.listen.mockImplementation(async (_event, handler) => {
    deliver = () => handler({ payload: terminal });
    return off;
  });
  backend.invoke.mockImplementation(async (command: string) => {
    if (command === "tasks_list") {
      queueMicrotask(deliver);
      return [{ id: "task-1", status: "running" }];
    }
    throw Error(command);
  });
  expect(await appService.waitTask("task-1")).toEqual(terminal);
  expect(backend.invoke).toHaveBeenCalledTimes(1);
  expect(off).toHaveBeenCalledOnce();
});

it("定向添加候选沿用明确部位且不启用拖入自动应用", async () => {
  const paths = ["B:/images/one.png", "B:/images/two.png"];
  const target = {
    heroId: "10007",
    sectionKey: "hand_card",
    canonical: "UT_HandCard_10007",
  };
  const targets = Object.fromEntries(paths.map((path) => [path, target]));

  await appService.importDrop(paths, targets, undefined, undefined, {
    dropMode: false,
    taskTitle: "添加候选",
  });

  expect(backend.invoke).toHaveBeenCalledWith("task_execute", {
    kind: "images-import",
    title: "添加候选",
    args: { paths, targets, dropMode: false, expectedHashes: undefined },
  });
});
