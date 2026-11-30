import { describe, expect, it } from "vitest";
import { extensionSurfaces } from "../../../../src-ui/core/domain/extensionSurfaces";
import type { ExtensionManifest } from "../../../../src-ui/core/ipc/generated/ExtensionManifest";

const plugin = (id: string, version = "1.0.0"): ExtensionManifest => ({
  id,
  name: id,
  author: "测试作者",
  description: "测试插件",
  apiVersion: 1,
  version,
  contributes: {
    sidebar: [{ id: "settings", title: "工作页", blocks: [] }],
    settings: [{ id: "settings", title: "设置页", blocks: [] }],
  },
});

describe("插件扩展入口", () => {
  it("同名页面按插件隔离，侧栏与设置各自使用声明的标题", () => {
    const surfaces = extensionSurfaces(
      [plugin("creator.first"), plugin("creator.second")],
      undefined,
      undefined,
    );
    expect(surfaces.sidebar.map(({ key, title }) => [key, title])).toEqual([
      ["plugin:creator.first:sidebar:settings", "工作页"],
      ["plugin:creator.second:sidebar:settings", "工作页"],
    ]);
    expect(surfaces.settings.map(({ key, title }) => [key, title])).toEqual([
      ["plugin:creator.first:settings:settings", "设置页"],
      ["plugin:creator.second:settings:settings", "设置页"],
    ]);
  });

  it("只注册当前可用的内置插件及其页面", () => {
    const previewId = "a".repeat(32);
    const state = extensionSurfaces(
      [],
      { installed: true, version: "1.2.0" },
      {
        installed: true,
        valid: true,
        entrypoint:
          "http://apmm-preview.localhost/" + previewId + "/viewer/index.html",
      },
    );
    expect(state.sidebar.map((page) => page.key)).toEqual([
      "plugin:asset-tool:sidebar:workspace",
      "plugin:ui-preview:sidebar:preview",
    ]);
    expect(state.settings.map((page) => page.key)).toEqual([
      "plugin:asset-tool:settings:settings",
    ]);
    expect(state.sidebar[1].key).toBe("plugin:ui-preview:sidebar:preview");
    expect(state.sidebar[1].instance).toContain(previewId);
    expect(extensionSurfaces([], { installed: false }, undefined)).toEqual({
      sidebar: [],
      settings: [],
    });
  });

  it("为裁切工具清单提供受宿主控制的专用页面", () => {
    const state = extensionSurfaces(
      [
        {
          ...plugin("studio.apmm-crop-tool"),
          contributes: {
            sidebar: [
              { id: "crop", title: "APMM 裁切工具", icon: "panels", blocks: [] },
            ],
            settings: [],
          },
        },
      ],
      undefined,
      undefined,
    );
    expect(state.sidebar[0]).toMatchObject({
      key: "plugin:studio.apmm-crop-tool:sidebar:crop",
      renderer: "crop-tool",
    });
  });

  it("插件更新保留路由，生成新的页面实例", () => {
    const before = extensionSurfaces(
      [plugin("creator.first")],
      undefined,
      undefined,
    );
    const after = extensionSurfaces(
      [plugin("creator.first", "1.1.0")],
      undefined,
      undefined,
    );
    expect(after.sidebar[0].key).toBe(before.sidebar[0].key);
    expect(after.sidebar[0].instance).not.toBe(before.sidebar[0].instance);
  });

  it("相同插件和页面 ID 也会按侧栏与设置入口隔离路由", () => {
    const surfaces = extensionSurfaces(
      [plugin("creator.first")],
      undefined,
      undefined,
    );
    expect(surfaces.sidebar[0].key).not.toBe(surfaces.settings[0].key);
  });

  it("卸载后移除插件所有导航入口", () => {
    const before = extensionSurfaces(
      [plugin("creator.first")],
      undefined,
      undefined,
    );
    const after = extensionSurfaces([], undefined, undefined);
    expect(before.sidebar[0].key).toBe("plugin:creator.first:sidebar:settings");
    expect(after.sidebar).toEqual([]);
    expect(after.settings).toEqual([]);
  });
});
