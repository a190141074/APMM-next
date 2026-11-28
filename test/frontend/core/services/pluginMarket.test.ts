import { describe, expect, it, vi } from "vitest";
vi.mock("../../../../src-ui/core/services/app", () => ({ appService: {} }));
import {
  queuePluginInstall,
  PLUGIN_STATUS_KEYS,
  queuePluginArchive,
} from "../../../../src-ui/core/services/pluginMarket";
import type { appService } from "../../../../src-ui/core/services/app";

describe("插件市场安装队列", () => {
  it("选择签名 ZIP 后仅提交全局任务，不把安装生命周期绑定页面", async () => {
    const task = vi.fn(async () => "install-id");
    const waitTask = vi.fn();
    const cancel = vi.fn();
    const id = await queuePluginInstall(
      "ui-preview",
      "B:/acceptance/plugin.zip",
      { task, waitTask, cancel } as unknown as typeof appService,
    );
    expect(id).toBe("install-id");
    expect(task).toHaveBeenCalledWith(
      "ui-preview-install",
      "安装或更新游戏 UI 预览",
      { path: "B:/acceptance/plugin.zip" },
    );
    expect(waitTask).not.toHaveBeenCalled();
    expect(cancel).not.toHaveBeenCalled();
  });

  it("资产工具继续支持在线安装和离线包，并共享终态状态刷新", async () => {
    const task = vi.fn(async () => "asset-id");
    const api = { task } as unknown as typeof appService;
    await queuePluginInstall("asset-tool", undefined, api);
    await queuePluginInstall("asset-tool", "B:/acceptance/asset.zip", api);
    expect(task.mock.calls).toEqual([
      ["aux-install", "安装或更新 APMM 资产工具", {}],
      [
        "aux-install",
        "安装或更新 APMM 资产工具",
        { path: "B:/acceptance/asset.zip" },
      ],
    ]);
    expect(PLUGIN_STATUS_KEYS).toContain("ui_preview_status");
    expect(PLUGIN_STATUS_KEYS).toContain("auxiliary_status");
  });

  it("按签名识别结果将拖入的 UI 预览 ZIP 加入正确的安装队列", async () => {
    const command = vi.fn(async () => ({ id: "ui-preview", version: "1.1.0" }));
    const task = vi.fn(async () => "preview-install-id");
    const api = { command, task } as unknown as typeof appService;

    const result = await queuePluginArchive(
      "B:/acceptance/ui-preview.zip",
      api,
    );

    expect(command).toHaveBeenCalledWith("plugin_archive_inspect", {
      path: "B:/acceptance/ui-preview.zip",
    });
    expect(task).toHaveBeenCalledWith(
      "ui-preview-install",
      "安装或更新游戏 UI 预览",
      { path: "B:/acceptance/ui-preview.zip" },
    );
    expect(result).toEqual({
      id: "ui-preview",
      version: "1.1.0",
      taskId: "preview-install-id",
    });
  });

  it("拒绝未知 ZIP 身份且不创建安装任务", async () => {
    const command = vi.fn(async () => ({
      id: "third-party",
      version: "1.0.0",
    }));
    const task = vi.fn();
    const api = { command, task } as unknown as typeof appService;

    await expect(
      queuePluginArchive("B:/acceptance/other.zip", api),
    ).rejects.toThrow("不支持的插件 ZIP");
    expect(task).not.toHaveBeenCalled();
  });
});
