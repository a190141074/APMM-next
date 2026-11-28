import { IPC } from "../ipc/commands";
import { appService } from "./app";
import type { PluginArchiveIdentity } from "../ipc/generated/PluginArchiveIdentity";

export const PLUGIN_STATUS_KEYS = [
  IPC.auxiliary_status,
  IPC.ui_preview_status,
] as const;

/** 安装只提交给全局任务队列；离开插件市场不取消已创建的安装任务。 */
export function queuePluginInstall(
  kind: "asset-tool" | "ui-preview",
  path?: string,
  api = appService,
) {
  if (kind === "ui-preview" && !path)
    throw new Error("请选择受信的 UI 预览插件 ZIP。");
  return api.task(
    kind === "ui-preview" ? "ui-preview-install" : "aux-install",
    kind === "ui-preview"
      ? "安装或更新游戏 UI 预览"
      : "安装或更新 APMM 资产工具",
    path ? { path } : {},
  );
}

/** 先由受信清单识别 ZIP，再将支持的插件交给现有后台安装队列。 */
export async function queuePluginArchive(
  path: string,
  api = appService,
): Promise<PluginArchiveIdentity & { taskId: string }> {
  if (!path.trim()) throw new Error("请选择插件 ZIP。");
  const identity = await api.command<PluginArchiveIdentity>(
    IPC.plugin_archive_inspect,
    { path },
  );
  if (identity.id !== "asset-tool" && identity.id !== "ui-preview")
    throw new Error("不支持的插件 ZIP");
  if (!identity.version.trim()) throw new Error("插件 ZIP 版本无效");
  const taskId = await queuePluginInstall(identity.id, path, api);
  return { ...identity, taskId };
}
