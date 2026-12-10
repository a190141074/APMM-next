// Modified by OpenAI - 2026-12-10
import { describe, expect, it, vi } from "vitest";
vi.mock("../../../../src-ui/core/services/app", () => ({ appService: {} }));
import { createAssetWorkbenchService } from "../../../../src-ui/core/services/assetWorkbench";

describe("图片工作台服务边界", () => {
  it("查询和范围任务固定同一公共目录修订", async () => {
    const command = vi.fn(async () => ({}));
    const task = vi.fn(async () => "task-b");
    const api = createAssetWorkbenchService(
      { command, task } as never,
      "catalog-b",
    );
    await api.query({ sections: ["new_part"] });
    await api.prepareScope([{ sections: ["new_part"] }]);
    expect(command).toHaveBeenCalledWith("asset_workbench_query", {
      query: { sections: ["new_part"], offset: 0, limit: 72 },
      catalogRevision: "catalog-b",
    });
    expect(task).toHaveBeenCalledWith("aux-run", "加载所选范围", {
      command: "prepare-selection",
      queries: [{ sections: ["new_part"] }],
      catalogRevision: "catalog-b",
    });
  });
  it("查询和更新检查都是只读命令，不会自动扫描", async () => {
    const command = vi.fn(async () => ({}));
    const task = vi.fn();
    const api = createAssetWorkbenchService({ command, task } as never);
    await api.query({ category: "heroes", offset: 72, limit: 72 });
    await api.check();
    expect(command.mock.calls).toEqual([
      [
        "asset_workbench_query",
        { query: { category: "heroes", offset: 72, limit: 72 } },
      ],
      ["asset_workbench_check", {}],
    ]);
    expect(task).not.toHaveBeenCalled();
  });
  it("选择一个资源只提交精确 ID 与目录指纹，不扩大为全量分类", async () => {
    const task = vi.fn(async () => "task-1");
    const waitTask = vi.fn();
    const cancel = vi.fn();
    const api = createAssetWorkbenchService({
      task,
      waitTask,
      cancel,
    } as never);
    await api.extract(["texture-1", "texture-1"], "catalog-a");
    expect(task).toHaveBeenCalledWith("aux-run", "提取所选原图", {
      command: "extract-selection",
      ids: ["texture-1"],
      catalogFingerprint: "catalog-a",
    });
    expect(waitTask).not.toHaveBeenCalled();
    expect(cancel).not.toHaveBeenCalled();
  });
  it("全选当前范围交给宿主解析完整结果，保存方案不固定某次文件列表", async () => {
    const command = vi.fn(async () => ({
      ids: ["a", "b"],
      catalogFingerprint: "v2",
    }));
    const api = createAssetWorkbenchService({ command } as never);
    const scope = {
      id: "all-cards",
      name: "卡面",
      query: { category: "cards" },
    };
    await api.resolve([scope], ["one-hero"]);
    expect(command).toHaveBeenCalledWith("asset_workbench_resolve", {
      scopes: [scope],
      ids: ["one-hero"],
    });
  });
  it("空清单也能按规范范围加载和提取，不先提交全量扫描", async () => {
    const task = vi.fn(async () => "scope-task");
    const command = vi.fn();
    const api = createAssetWorkbenchService({ task, command } as never);
    const queries = [
      { category: "heroes", entityIds: ["101", "101"], offset: 72 },
      { category: "cards", search: " 新卡面 " },
    ];
    await api.prepareScope(queries);
    await api.extractScope(queries, ["skip-1", "skip-1"]);
    const clean = [
      { category: "heroes", entityIds: ["101"] },
      { category: "cards", search: "新卡面" },
    ];
    expect(task.mock.calls).toEqual([
      [
        "aux-run",
        "加载所选范围",
        { command: "prepare-selection", queries: clean },
      ],
      [
        "aux-run",
        "提取所选范围",
        { command: "extract-scope", queries: clean, excludedIds: ["skip-1"] },
      ],
    ]);
    expect(command).not.toHaveBeenCalled();
  });
});
