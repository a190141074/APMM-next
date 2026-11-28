// 插件模拟复用生产命令，验证状态、安装来源和隔离边界，不使用真实文件。
import { describe, expect, it } from "vitest";
import { IPC } from "../../../../src-ui/core/ipc/commands";
import {
  commitMockPluginTask,
  mockPlugins,
  MOCK_EXTENSION_FILES,
  MOCK_PLUGIN_FILES,
} from "../../../../src-ui/core/ipc/mockPlugins";
import type { WorkspaceSnapshot } from "../../../../src-ui/core/ipc/generated/WorkspaceSnapshot";
const workspace = () =>
  ({
    settings: {},
    resources: [],
    revision: 0,
  }) as unknown as WorkspaceSnapshot;

describe("插件市场浏览器模拟", () => {
  it("资产工具从未安装经离线旧版、检查、更新再卸载，返回值不能改写内存", () => {
    const state = workspace();
    const call = (command: string, args = {}) =>
      mockPlugins(command, args, state).value as any;
    expect(call(IPC.auxiliary_status)).toMatchObject({
      installed: false,
      version: null,
    });
    commitMockPluginTask(
      "aux-install",
      { path: MOCK_PLUGIN_FILES[0].path },
      state,
    );
    expect(call(IPC.auxiliary_check_update)).toMatchObject({
      currentVersion: "0.1.0",
      availableVersion: "0.2.0",
    });
    const previous = call(IPC.auxiliary_status);
    previous.version = "forged";
    expect(call(IPC.auxiliary_status).version).toBe("0.1.0");
    commitMockPluginTask("aux-install", {}, state);
    expect(call(IPC.auxiliary_status)).toMatchObject({
      installed: true,
      version: "0.2.0",
    });
    call(IPC.auxiliary_uninstall);
    expect(call(IPC.auxiliary_status).installed).toBe(false);
  });
  it("UI预览只模拟安装状态，旧版到新版可检查且不伪造真实iframe入口", () => {
    const state = workspace();
    const call = (command: string) =>
      mockPlugins(command, {}, state).value as any;
    commitMockPluginTask(
      "ui-preview-install",
      { path: MOCK_PLUGIN_FILES[2].path },
      state,
    );
    expect(call(IPC.ui_preview_status)).toMatchObject({
      installed: true,
      valid: true,
      version: "1.0.0",
      entrypoint: null,
    });
    expect(call(IPC.ui_preview_check_update).availableVersion).toBe("1.1.0");
    commitMockPluginTask(
      "ui-preview-install",
      { path: MOCK_PLUGIN_FILES[3].path },
      state,
    );
    expect(call(IPC.ui_preview_status).version).toBe("1.1.0");
    call(IPC.ui_preview_uninstall);
    expect(call(IPC.ui_preview_status).installed).toBe(false);
  });
  it("插件拖入模拟只识别列出的示例 ZIP，未知名称不进入安装队列", () => {
    const state = workspace();
    expect(
      mockPlugins(
        IPC.plugin_archive_inspect,
        { path: "ui-preview-1.1.0.zip" },
        state,
      ),
    ).toMatchObject({
      handled: true,
      value: { id: "ui-preview", version: "1.1.0" },
    });
    expect(() =>
      mockPlugins(IPC.plugin_archive_inspect, { path: "unknown.zip" }, state),
    ).toThrow("未识别");
    expect(() =>
      commitMockPluginTask(
        "ui-preview-install",
        { path: "unknown.zip" },
        state,
      ),
    ).toThrow("示例 ZIP");
    expect(mockPlugins(IPC.ui_preview_status, {}, state).value).toMatchObject({
      installed: false,
    });
  });
  it("示例清单导入提供侧栏和设置，升级不重复、卸载后重装保留选项", () => {
    const state = workspace();
    const call = (command: string, args = {}) =>
      mockPlugins(command, args, state).value as any;
    const manifest = call(IPC.extension_install, {
      path: MOCK_EXTENSION_FILES[0].path,
    });
    expect(manifest.contributes.sidebar).toHaveLength(1);
    expect(manifest.contributes.settings).toHaveLength(1);
    call(IPC.extension_save_setting, {
      id: manifest.id,
      key: "enabled",
      value: false,
    });
    call(IPC.extension_save_setting, {
      id: manifest.id,
      key: "title",
      value: "批注笔记",
    });
    call(IPC.extension_install, { path: MOCK_EXTENSION_FILES[1].path });
    expect(call(IPC.extension_list)).toMatchObject([
      { id: manifest.id, version: "1.1.0" },
    ]);
    call(IPC.extension_uninstall, { id: manifest.id });
    expect(call(IPC.extension_list)).toEqual([]);
    expect(() => call(IPC.extension_settings, { id: manifest.id })).toThrow(
      "未安装",
    );
    call(IPC.extension_install, { path: MOCK_EXTENSION_FILES[1].path });
    expect(call(IPC.extension_settings, { id: manifest.id })).toEqual({
      enabled: false,
      title: "批注笔记",
    });
    expect(() =>
      call(IPC.extension_save_setting, {
        id: manifest.id,
        key: "enabled",
        value: "yes",
      }),
    ).toThrow("类型");
  });
  it("仅接受列出的示例来源，错误任务不改变状态，工作区彼此隔离", () => {
    const first = workspace(),
      second = workspace();
    expect(() =>
      commitMockPluginTask("aux-install", { path: "D:/real.zip" }, first),
    ).toThrow("预览 ZIP");
    expect(() =>
      commitMockPluginTask(
        "ui-preview-install",
        { path: MOCK_PLUGIN_FILES[0].path },
        first,
      ),
    ).toThrow("示例 ZIP");
    expect(() =>
      mockPlugins(
        IPC.extension_install,
        { path: "https://remote/manifest.json" },
        first,
      ),
    ).toThrow("示例清单");
    expect(() => commitMockPluginTask("aux-run", {}, first)).toThrow("未知");
    commitMockPluginTask("aux-install", {}, first);
    expect(mockPlugins(IPC.auxiliary_status, {}, second).value).toMatchObject({
      installed: false,
    });
    expect(mockPlugins("not_a_plugin_command", {}, first).handled).toBe(false);
  });
});
