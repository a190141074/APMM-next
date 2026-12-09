import { mockPublication } from "./mockPublication";
import { mockManagement } from "./mockManagement";
import { mockAuthor } from "./mockAuthor";
import { mockPackages } from "./mockPackages";
import { mockTasks } from "./mockTasks";
import { mockPlugins } from "./mockPlugins";
import { mockApx } from "./mockApx";
import { mockWorkshop } from "./mockWorkshop";
import { mockImportSessions } from "./mockImportSessions";
import { loadPreviewWorkspace } from "./mockPreviewSamples";
import { IPC } from "./commands";
import { version as appVersion } from "../../../package.json";
import type { WorkspaceSnapshot } from "./generated/WorkspaceSnapshot";
import type { ResourceRecord } from "./generated/ResourceRecord";
import type { ResourceAction } from "./generated/ResourceAction";
import type { WorkspaceDelta } from "./generated/WorkspaceDelta";
const rows: ResourceRecord[] = [];
let loaded = false;
export const demo: WorkspaceSnapshot = {
  revision: 0,
  version: appVersion,
  dataDir: "本地预览（应用操作仅影响本页）",
  gameDir: "Astral Party",
  resources: rows,
  settings: {
    authorMode: localStorage.getItem("apmm.demo-author-mode") === "true",
    appearance: JSON.parse(
      localStorage.getItem("apmm.demo-appearance") || "null",
    ),
    outimgPath: "",
    searchMode: "smart",
    updateSkippedVersion: null,
    updateLastCheckedAt: null,
    pluginPlatform: "CN_STEAM",
    pluginDirectoryDefaultPolicy: "ask",
    presets: [],
    previewDownloadPrompt:
      localStorage.getItem("apmm.demo-preview-download-prompt") !== "false",
    updateAutoCheck: true,
    updateIntervalMinutes: 60,
  },
  migrated: true,
};
export async function mockCall<T>(
  command: string,
  args: Record<string, any> = {},
): Promise<T> {
  if (command === IPC.workspace_snapshot) {
    if (!loaded) {
      const response = await fetch("/__workspace");
      await loadPreviewWorkspace(response, demo);
      loaded = true;
    }
    return structuredClone(demo) as T;
  }
  const publication = await mockPublication(command, args, demo);
  if (publication.handled) return publication.value as T;
  const management = mockManagement(command, args, demo);
  if (management.handled) return management.value as T;
  for (const handler of [
    mockPlugins,
    mockApx,
    mockWorkshop,
    mockImportSessions,
    mockAuthor,
    mockPackages,
    mockTasks,
  ]) {
    const result = handler(command, args, demo);
    if (result.handled) return result.value as T;
  }
  if (command === IPC.resources_apply) {
    const items = args.items as ResourceAction[];
    if (!items.length) throw new Error("请选择资源");
    const updates = items.map((item) => {
      const row = demo.resources.find(
        (row) =>
          row.entityId === item.entityId &&
          row.section === item.section &&
          row.canonical === item.canonical,
      );
      if (!row || !row.applicationSlot) throw new Error("不支持的应用槽位");
      if (item.hash !== null) {
        if (row.disabled) throw new Error("请先启用被禁用的资源");
        if (!row.files.some((file) => file.hash === item.hash))
          throw new Error("所选 Mod 不存在");
      }
      return { ...row, activeHash: item.hash, disabled: false };
    });
    // 演示提交也先验证整组，再一次性发布，避免前端验收掩盖真实失败语义。
    const byKey = new Map(updates.map((row) => [row.key, row]));
    const baseRevision = demo.revision;
    demo.resources = demo.resources.map((row) => byKey.get(row.key) ?? row);
    demo.revision += 1;
    return structuredClone({
      baseRevision,
      revision: demo.revision,
      resources: updates,
      removedKeys: [],
      fullRefresh: false,
    } satisfies WorkspaceDelta) as T;
  }
  if (command === IPC.settings_set) {
    if ("authorMode" in args.patch)
      localStorage.setItem(
        "apmm.demo-author-mode",
        String(args.patch.authorMode),
      );
    Object.assign(demo.settings, args.patch);
    demo.revision += 1;
    if ("previewDownloadPrompt" in args.patch)
      localStorage.setItem(
        "apmm.demo-preview-download-prompt",
        String(args.patch.previewDownloadPrompt),
      );
    if (args.patch.appearance)
      localStorage.setItem(
        "apmm.demo-appearance",
        JSON.stringify(args.patch.appearance),
      );
    return demo.settings as T;
  }
  if (command === IPC.preview_status)
    return {
      installed: true,
      message: `${demo.resources.filter((r) => r.originalUrl).length} 张本地原图可用`,
    } as T;
  if (command === IPC.update_check)
    return {
      available: false,
      currentVersion: appVersion,
      latestVersion: appVersion,
      message: "浏览器预览不检查软件更新",
    } as T;
  if (command === IPC.update_startup_status) return null as T;
  if (command === IPC.update_download_status) return null as T;
  throw Error("此操作需要在桌面应用中执行。");
}
