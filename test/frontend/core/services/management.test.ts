// Modified by OpenAI - 2026-12-10。
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  managementService,
  createdPresetId,
  pendingPresetTasks,
} from "../../../../src-ui/core/services/management";
import type { TaskSnapshot } from "../../../../src-ui/core/ipc/generated/TaskSnapshot";

const api = vi.hoisted(() => ({ task: vi.fn(), call: vi.fn() }));
vi.mock("../../../../src-ui/core/services/app", () => ({
  appService: api,
  call: api.call,
}));

describe("预设创建任务", () => {
  beforeEach(() => {
    api.task.mockReset();
    api.call.mockReset();
  });

  it("提交时携带预检返回的资料修订，不从最新工作区替换", async () => {
    await managementService.apply("saved-id", "analysis-a");
    expect(api.call).toHaveBeenCalledWith("preset_apply", {
      id: "saved-id",
      catalogRevision: "analysis-a",
    });
  });

  it("查询详情携带工作区资料修订，旧调用可以省略", async () => {
    await managementService.detail("saved-id", "analysis-a");
    expect(api.call).toHaveBeenCalledWith("preset_detail", {
      id: "saved-id",
      catalogRevision: "analysis-a",
    });
    await managementService.detail("legacy-id");
    expect(api.call).toHaveBeenCalledWith("preset_detail", {
      id: "legacy-id",
      catalogRevision: undefined,
    });
  });

  it("只排入后台任务并返回任务编号，保留固定范围", async () => {
    api.task.mockResolvedValue("queued-preset");
    const selected = [
      {
        category: "cursor",
        heroId: "cursor",
        sectionKey: "cursor",
        canonical: "cursor_up",
      },
    ];
    expect(
      await managementService.createTask("当前搭配", "local", selected),
    ).toBe("queued-preset");
    expect(api.task).toHaveBeenCalledWith(
      "preset-create",
      "创建预设：当前搭配",
      {
        name: "当前搭配",
        scope: "local",
        selected,
      },
    );
  });

  it("只有成功的创建任务才能选中已保存预设", () => {
    const task = {
      kind: "preset-create",
      status: "completed",
      result: { id: "saved-id" },
    } as unknown as TaskSnapshot;
    expect(createdPresetId(task)).toBe("saved-id");
    expect(createdPresetId({ ...task, status: "failed" })).toBeNull();
    expect(createdPresetId({ ...task, status: "cancelled" })).toBeNull();
    expect(createdPresetId({ ...task, kind: "scan" })).toBeNull();
    expect(createdPresetId({ ...task, result: { id: "" } })).toBeNull();
  });

  it("同时追踪多个创建任务，不丢失尚未返回快照的任务", () => {
    const first = {
      id: "first",
      kind: "preset-create",
      status: "completed",
      result: { id: "saved-first" },
    } as unknown as TaskSnapshot;
    const second = {
      id: "second",
      kind: "preset-create",
      status: "running",
    } as TaskSnapshot;
    const changes = pendingPresetTasks(
      ["first", "second", "not-observed"],
      [first, second],
    );
    expect(changes.remaining).toEqual(["second", "not-observed"]);
    expect(changes.finished.map((task) => createdPresetId(task))).toEqual([
      "saved-first",
    ]);
    expect(
      pendingPresetTasks(changes.remaining, [first, second]).finished,
    ).toEqual([]);
  });
});
