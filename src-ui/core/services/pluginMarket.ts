import { IPC } from "../ipc/commands";
import { appService } from "./app";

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
