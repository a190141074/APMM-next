import { describe, expect, it, vi } from "vitest";
vi.mock("../../../../src-ui/core/services/app", () => ({ appService: {} }));
import { createAssetWorkbenchService } from "../../../../src-ui/core/services/assetWorkbench";

describe("图片工作台服务边界", () => {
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
});
