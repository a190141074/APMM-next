// 总览只读已有补丁状态，不主动下载、安装或发起远端版本检查。
// Modified by OpenAI - 2026-12-15：补充 Steam 双渠道安装与检查状态字段。
import { appService } from "./app";
import { IPC } from "../ipc/commands";
export type ApxOverview = {
  platform: string;
  platformLabel: string;
  localPluginVersion: string | null;
  localPluginPlatform: string | null;
  remoteVersion: string | null;
  remoteGeneratedAt: string | null;
  installedFiles: number;
  totalFiles: number;
  directoryError: string | null;
  error: string | null;
  updateCheckCompleted: boolean;
  updateNotPublished: boolean;
  updateCheckError: string | null;
  files: {
    present: boolean;
    installed: boolean;
    validationError?: string | null;
  }[];
};
export const overviewService = {
  apx: (platform: string) =>
    appService.command<ApxOverview>(IPC.plugin_status, { platform }),
};
