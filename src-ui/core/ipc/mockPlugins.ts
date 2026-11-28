// 插件市场的浏览器状态只存在于当前工作区内存，不下载安装真实插件或读取本地清单。
import { IPC } from "./commands";
import type { WorkspaceSnapshot } from "./generated/WorkspaceSnapshot";
import type { ExtensionManifest } from "./generated/ExtensionManifest";
import type { ExtensionSettingValue } from "./generated/ExtensionSettingValue";

export const MOCK_PLUGIN_TASK_KINDS = [
  "aux-install",
  "ui-preview-install",
] as const;
export const MOCK_PLUGIN_FILES = [
  {
    name: "资产工具 0.1.0（预览示例）",
    path: "preview://plugins/asset-tool-0.1.0.zip",
  },
  {
    name: "资产工具 0.2.0（预览更新包）",
    path: "preview://plugins/asset-tool-0.2.0.zip",
  },
  {
    name: "游戏 UI 预览 1.0.0（预览示例）",
    path: "preview://plugins/ui-preview-1.0.0.zip",
  },
  {
    name: "游戏 UI 预览 1.1.0（预览更新包）",
    path: "preview://plugins/ui-preview-1.1.0.zip",
  },
];
export const MOCK_EXTENSION_FILES = [
  {
    name: "预览笔记插件 1.0.0（示例清单）",
    path: "preview://extensions/preview-notes-1.0.0.json",
  },
  {
    name: "预览笔记插件 1.1.0（更新清单）",
    path: "preview://extensions/preview-notes-1.1.0.json",
  },
];
const message = "浏览器模拟：安装、检查和卸载仅影响当前页面，刷新后重置。";
function previewPluginFile(path: unknown) {
  if (typeof path !== "string") return undefined;
  const leaf = path.replaceAll("\\", "/").split("/").pop();
  return MOCK_PLUGIN_FILES.find(
    (file) => file.path === path || file.path.split("/").pop() === leaf,
  );
}
type PluginState = {
  asset: string | null;
  preview: string | null;
  manifests: ExtensionManifest[];
  settings: Map<string, Record<string, ExtensionSettingValue>>;
};
const states = new WeakMap<WorkspaceSnapshot, PluginState>();
function state(workspace: WorkspaceSnapshot) {
  let value = states.get(workspace);
  if (!value) {
    value = { asset: null, preview: null, manifests: [], settings: new Map() };
    states.set(workspace, value);
  }
  return value;
}
function manifestFor(path: unknown): ExtensionManifest {
  const index = MOCK_EXTENSION_FILES.findIndex((file) => file.path === path);
  if (index < 0) throw Error("请选择预览提供的插件示例清单");
  return {
    apiVersion: 1,
    id: "preview.notes",
    name: "预览笔记插件",
    author: "APMM 预览示例",
    description: "用于批注插件安装、侧栏和设置流程，数据只保留在当前页面。",
    version: index ? "1.1.0" : "1.0.0",
    contributes: {
      sidebar: [
        {
          id: "notes",
          title: "预览笔记",
          description: null,
          icon: null,
          blocks: [{ kind: "paragraph", text: "这是可批注的插件示例页面。" }],
        },
      ],
      settings: [
        {
          id: "options",
          title: "预览笔记设置",
          description: null,
          icon: null,
          blocks: [
            {
              kind: "toggle",
              key: "enabled",
              label: "显示笔记",
              defaultValue: true,
            },
            {
              kind: "textInput",
              key: "title",
              label: "笔记标题",
              defaultValue: "我的笔记",
            },
          ],
        },
      ],
    },
  };
}
/** 与原生 IPC 使用同一命令形态；未识别命令交还其他模拟领域。 */
export function mockPlugins(
  command: string,
  args: Record<string, any>,
  workspace: WorkspaceSnapshot,
) {
  const current = state(workspace);
  let value: unknown;
  if (command === IPC.auxiliary_status)
    value = {
      installed: !!current.asset,
      version: current.asset,
      availableVersion: "0.2.0",
      bytes: current.asset ? 4096 : 0,
      message,
    };
  else if (command === IPC.auxiliary_check_update)
    value = {
      installed: !!current.asset,
      currentVersion: current.asset,
      availableVersion: "0.2.0",
      bytes: 4096,
      compatible: true,
      message,
    };
  else if (command === IPC.auxiliary_uninstall) current.asset = null;
  else if (command === IPC.ui_preview_status)
    value = {
      installed: !!current.preview,
      valid: !!current.preview,
      version: current.preview,
      bytes: current.preview ? 8192 : 0,
      pages: current.preview ? 5 : 0,
      entrypoint: null,
      message,
    };
  else if (command === IPC.ui_preview_check_update)
    value = {
      availableVersion: "1.1.0",
      bytes: 8192,
      compatible: true,
      message,
    };
  else if (command === IPC.ui_preview_uninstall) current.preview = null;
  else if (command === IPC.plugin_archive_inspect) {
    const match = previewPluginFile(args.path);
    if (!match) throw Error("未识别为受支持的 APMM 插件 ZIP");
    const index = MOCK_PLUGIN_FILES.indexOf(match);
    value = {
      id: index < 2 ? "asset-tool" : "ui-preview",
      version:
        index === 0
          ? "0.1.0"
          : index === 1
            ? "0.2.0"
            : index === 2
              ? "1.0.0"
              : "1.1.0",
    };
  } else if (command === IPC.extension_list) value = current.manifests;
  else if (command === IPC.extension_install) {
    const manifest = manifestFor(args.path);
    current.manifests = [
      ...current.manifests.filter((row) => row.id !== manifest.id),
      manifest,
    ];
    if (!current.settings.has(manifest.id))
      current.settings.set(manifest.id, { enabled: true, title: "我的笔记" });
    value = manifest;
  } else if (command === IPC.extension_uninstall) {
    if (!current.manifests.some((row) => row.id === args.id))
      throw Error("插件未安装");
    current.manifests = current.manifests.filter((row) => row.id !== args.id);
  } else if (
    command === IPC.extension_settings ||
    command === IPC.extension_save_setting
  ) {
    if (!current.manifests.some((row) => row.id === args.id))
      throw Error("插件未安装");
    const settings = current.settings.get(args.id)!;
    if (command === IPC.extension_save_setting) {
      if (args.key !== "enabled" && args.key !== "title")
        throw Error("未知插件选项");
      if (typeof args.value !== (args.key === "enabled" ? "boolean" : "string"))
        throw Error("插件选项类型错误");
      settings[args.key] = args.value;
    }
    value = settings;
  } else return { handled: false };
  return { handled: true, value: structuredClone(value) };
}
/** 仅由任务中心通过取消检查后同步提交，避免异步完成覆盖已取消状态。 */
export function commitMockPluginTask(
  kind: string,
  args: Record<string, any>,
  workspace: WorkspaceSnapshot,
) {
  const current = state(workspace);
  if (kind === "aux-install") {
    const match = args.path ? previewPluginFile(args.path) : null;
    if (match && !MOCK_PLUGIN_FILES.slice(0, 2).includes(match))
      throw Error("请选择资产工具的预览 ZIP");
    if (args.path && !match) throw Error("请选择资产工具的预览 ZIP");
    current.asset = match?.path.endsWith("-0.1.0.zip") ? "0.1.0" : "0.2.0";
    return {
      installed: true,
      version: current.asset,
      simulated: true,
      message,
    };
  }
  if (kind === "ui-preview-install") {
    const match = previewPluginFile(args.path);
    if (match && !MOCK_PLUGIN_FILES.slice(2).includes(match))
      throw Error("请选择游戏 UI 预览的示例 ZIP");
    if (!match) throw Error("请选择游戏 UI 预览的示例 ZIP");
    current.preview = match.path.endsWith("-1.0.0.zip") ? "1.0.0" : "1.1.0";
    return {
      installed: true,
      version: current.preview,
      simulated: true,
      message,
    };
  }
  throw Error("未知插件预览任务");
}
