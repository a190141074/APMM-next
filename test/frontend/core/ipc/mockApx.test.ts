// APX 模拟验证渠道隔离、版本与缓存递进，不读写游戏和真实下载目录。
// 修改日期：2026-12-08。新版本安装成功后，完整缓存等待独立后台任务完成。
// Modified by OpenAI - 2026-12-10。缓存回执与原生缓存任务保持相同边界。
// Modified by OpenAI - 2026-12-15。预览版模拟保持 Steam 两条渠道的目录和安装状态共享。
import { describe, expect, it } from "vitest";
import { IPC } from "../../../../src-ui/core/ipc/commands";
import {
  mockApx,
  commitMockApxTask,
} from "../../../../src-ui/core/ipc/mockApx";
import type { WorkspaceSnapshot } from "../../../../src-ui/core/ipc/generated/WorkspaceSnapshot";
const workspace = () =>
  ({
    settings: {},
    resources: [],
    revision: 0,
  }) as unknown as WorkspaceSnapshot;

describe("APX浏览器模拟", () => {
  it.each(["apx-cache", "apx-prefetch"])(
    "%s 返回缓存回执，不携带安装诊断",
    (kind) => {
      const state = workspace();
      const result = commitMockApxTask(
        kind,
        { platform: "CN_BILIBILI" },
        state,
      );
      expect(result).toMatchObject({
        platform: "CN_BILIBILI",
        cacheComplete: true,
        cacheFiles: 3,
      });
      expect(result).not.toHaveProperty("installedFiles");
      expect(result).not.toHaveProperty("warning");
      expect(
        mockApx(IPC.plugin_status, { platform: "CN_BILIBILI" }, state).value,
      ).toMatchObject({ installedFiles: 0 });
    },
  );
  it("检查、缓存、安装、远端新版、更新与还原保留各自状态", () => {
    const state = workspace();
    const status = () => mockApx(IPC.plugin_status, {}, state).value as any;
    expect(status()).toMatchObject({
      localPluginVersion: null,
      remoteVersion: "1.0.0",
      cacheComplete: false,
    });
    commitMockApxTask("apx-cache", {}, state);
    expect(status()).toMatchObject({
      cacheComplete: true,
      cacheVersion: "1.0.0",
      installedFiles: 0,
    });
    commitMockApxTask("apx-install", {}, state);
    expect(status()).toMatchObject({
      localPluginVersion: "1.0.0",
      installedFiles: 3,
    });
    mockApx(IPC.plugin_check_update, {}, state);
    expect(status()).toMatchObject({
      localPluginVersion: "1.0.0",
      remoteVersion: "1.1.0",
      cacheVersion: "1.0.0",
      cacheUpToDate: false,
    });
    commitMockApxTask("apx-install", {}, state);
    expect(status()).toMatchObject({
      localPluginVersion: "1.1.0",
      installedFiles: 3,
      cacheUpToDate: false,
    });
    commitMockApxTask("apx-prefetch", {}, state);
    expect(status()).toMatchObject({
      cacheUpToDate: true,
    });
    commitMockApxTask("apx-restore", {}, state);
    expect(status()).toMatchObject({
      localPluginVersion: null,
      installedFiles: 0,
      cacheComplete: true,
    });
    expect(
      status().files.every(
        (file: any) => !file.present && !file.validationError,
      ),
    ).toBe(true);
  });
  it("仅导出缓存允许旧版，新下载导出推进缓存但不安装，错误导出不提交", () => {
    const state = workspace();
    const args = { destination: "preview://exports/APX.zip", useCached: true };
    expect(() => commitMockApxTask("apx-export", args, state)).toThrow(
      "没有完整缓存",
    );
    commitMockApxTask("apx-cache", {}, state);
    mockApx(IPC.plugin_check_update, {}, state);
    expect(commitMockApxTask("apx-export", args, state)).toMatchObject({
      version: "1.0.0",
      simulated: true,
    });
    expect(() =>
      commitMockApxTask("apx-export", { destination: "D:/real.zip" }, state),
    ).toThrow("预览导出位置");
    expect(
      (mockApx(IPC.plugin_status, {}, state).value as any).cacheVersion,
    ).toBe("1.0.0");
    expect(
      commitMockApxTask("apx-export", { ...args, useCached: false }, state),
    ).toMatchObject({ version: "1.1.0" });
    expect(mockApx(IPC.plugin_status, {}, state).value).toMatchObject({
      localPluginVersion: null,
    });
  });
  it("渠道和工作区相互隔离，Android不可安装，国际服不支持补丁", () => {
    const state = workspace();
    commitMockApxTask("apx-install", { platform: "CN_STEAM" }, state);
    expect(
      mockApx(IPC.plugin_status, { platform: "CN_TAPTAP" }, state).value,
    ).toMatchObject({ installedFiles: 0 });
    expect(mockApx(IPC.plugin_status, {}, workspace()).value).toMatchObject({
      installedFiles: 0,
    });
    expect(() =>
      commitMockApxTask("apx-install", { platform: "CN_ANDROID" }, state),
    ).toThrow("仅支持导出");
    expect(() =>
      commitMockApxTask("apx-cache", { platform: "INT_STEAM" }, state),
    ).toThrow("国际服");
    expect(() =>
      mockApx(IPC.plugin_status, { platform: "forged" }, state),
    ).toThrow("未知");
    expect(mockApx("unknown", {}, state).handled).toBe(false);
  });
  it("Steam 测试版共用安装状态和目录，但保留独立缓存", () => {
    const state = workspace();
    commitMockApxTask("apx-install", { platform: "CN_STEAM_TEST" }, state);
    expect(
      mockApx(IPC.plugin_status, { platform: "CN_STEAM" }, state).value,
    ).toMatchObject({
      localPluginVersion: "1.0.0",
      localPluginPlatform: "CN_STEAM_TEST",
      gameRootDir: "preview://apx/CN_STEAM/game",
    });
    expect(
      mockApx(IPC.plugin_status, { platform: "CN_STEAM_TEST" }, state).value,
    ).toMatchObject({
      localPluginVersion: "1.0.0",
      localPluginPlatform: "CN_STEAM_TEST",
      gameRootDir: "preview://apx/CN_STEAM/game",
    });

    commitMockApxTask("apx-cache", { platform: "CN_STEAM_TEST" }, state);
    expect(
      mockApx(IPC.plugin_status, { platform: "CN_STEAM_TEST" }, state).value,
    ).toMatchObject({ cacheVersion: "1.0.0", cacheComplete: true });
    expect(
      mockApx(IPC.plugin_status, { platform: "CN_STEAM" }, state).value,
    ).toMatchObject({ cacheVersion: null, cacheComplete: false });

    mockApx(
      IPC.plugin_set_directory,
      { platform: "CN_STEAM", which: "root", path: "preview://shared/game" },
      state,
    );
    expect(
      mockApx(IPC.plugin_status, { platform: "CN_STEAM_TEST" }, state).value,
    ).toMatchObject({ gameRootDir: "preview://shared/game" });
  });
  it("模拟目录匹配和修改只接受预览路径，状态返回值不可反写", () => {
    const state = workspace();
    expect(
      mockApx(IPC.plugin_match_directory, { which: "data" }, state).value,
    ).toEqual(["preview://apx/CN_STEAM/game/Data"]);
    expect(() =>
      mockApx(
        IPC.plugin_set_directory,
        { which: "data", path: "C:/Game" },
        state,
      ),
    ).toThrow("示例目录");
    expect(() =>
      mockApx(IPC.plugin_match_directory, { which: "__proto__" }, state),
    ).toThrow("未知 APX 目录");
    mockApx(
      IPC.plugin_set_directory,
      { which: "data", path: "preview://other-game/Data" },
      state,
    );
    const result = mockApx(IPC.plugin_status, {}, state).value as any;
    expect(result.gameDataDir).toBe("preview://other-game/Data");
    result.remoteVersion = "forged";
    expect(
      (mockApx(IPC.plugin_status, {}, state).value as any).remoteVersion,
    ).toBe("1.0.0");
  });
});
