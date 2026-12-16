// 版本卡片展示当前程序和所选渠道的真实补丁状态，点击只进入对应管理页。
// 修改于 2026-11-29：总览仅保留补丁版本，详细清单信息仍在 APX 页面。
// Modified by OpenAI - 2026-12-15。总览缓存比较 Steam 国服和测试版更新。
// Modified by OpenAI - 2026-12-16。未检查的清单不显示待确认提醒。
import { useQuery } from "@tanstack/react-query";
import { Blocks, ChevronRight } from "lucide-react";
import { overviewService } from "../core/services/overview";
import { IPC } from "../core/ipc/commands";
import { apxInstallState, compareSteamApxChannels } from "../core/domain/apx";
import type { Route } from "../core/domain/resources";

const steamChannels = ["CN_STEAM", "CN_STEAM_TEST"] as const;
const steamChannelLabel: Record<string, string> = {
  CN_STEAM: "Steam 国服",
  CN_STEAM_TEST: "Steam 国服测试版",
};

/** 总览只读取两条 Steam 渠道的本地状态缓存，不发起网络请求。 */
export function useOverviewSteamApxComparison() {
  const regular = useQuery({
    queryKey: [IPC.plugin_status, { platform: steamChannels[0] }],
    queryFn: () => overviewService.apx(steamChannels[0]),
    staleTime: 60000,
    retry: false,
  });
  const test = useQuery({
    queryKey: [IPC.plugin_status, { platform: steamChannels[1] }],
    queryFn: () => overviewService.apx(steamChannels[1]),
    staleTime: 60000,
    retry: false,
  });
  return compareSteamApxChannels([
    { status: regular.data, failed: regular.isError },
    { status: test.data, failed: test.isError },
  ]);
}
export function useOverviewApxStatus(platform: string) {
  const q = useQuery({
    queryKey: [IPC.plugin_status, { platform }],
    queryFn: () => overviewService.apx(platform),
    staleTime: 60000,
  });
  const status = q.data;
  const state = q.isPending
    ? "读取中"
    : q.isError
      ? "读取失败"
      : status?.directoryError
        ? "待配置"
        : status?.error
          ? "待检查"
          : status
            ? apxInstallState({
                ...status,
                localPluginVersion: status.localPluginVersion || undefined,
                remoteVersion: status.remoteVersion || undefined,
              })
            : "待检查";
  return { status, state };
}

export function OverviewVersions({
  version,
  platform,
  navigate,
}: {
  version: string;
  platform: string;
  navigate: (route: Route, settingsCategory?: string) => void;
}) {
  const { status, state } = useOverviewApxStatus(platform);
  const steam = useOverviewSteamApxComparison();
  return (
    <div className="overview-version-grid">
      <button
        className="overview-version-card"
        aria-label={`APMM 当前版本 ${version}，打开软件设置`}
        onClick={() => navigate("settings", "updates")}
      >
        <img src="/logo.svg" alt="" />
        <div>
          <strong>APMM</strong>
          <small>v{version}</small>
        </div>
        <ChevronRight size={14} />
        <span className="version-state">当前版本</span>
      </button>
      <button
        className="overview-version-card"
        aria-label="APX 版本与安装状态"
        onClick={() => navigate("apx")}
      >
        <span className="version-icon">
          <Blocks size={22} />
        </span>
        <div>
          <strong>APX</strong>
          <small>
            {status?.remoteVersion ? `v${status.remoteVersion}` : "版本待检查"}
          </small>
        </div>
        <ChevronRight size={14} />
        <span
          className={`version-state ${state === "待更新" ? "update" : ""}`}
          title={status?.platformLabel}
        >
          {state}
          {status?.platformLabel ? ` · ${status.platformLabel}` : ""}
        </span>
      </button>
      {steam.installed &&
        (steam.needsUpdate || (steam.unresolved && steam.error)) && (
          <div
            className={`overview-steam-update ${steam.needsUpdate ? "available" : ""}`}
            role="status"
          >
            <div>
              <strong>
                {steam.needsUpdate
                  ? `${steamChannelLabel[steam.latestPlatform || ""] || steam.latestPlatform} v${steam.latestVersion} 可更新`
                  : "Steam APX 更新状态待确认"}
              </strong>
              <small>
                {steam.needsUpdate
                  ? `当前安装 ${steamChannelLabel[steam.installedPlatform || ""] || steam.installedPlatform} v${steam.installedVersion}；切换渠道后由玩家手动安装。`
                  : steam.error ||
                    "请检查 Steam 国服和测试版清单后再比较版本。"}
              </small>
            </div>
            <button className="button" onClick={() => navigate("apx")}>
              查看 Steam 更新
            </button>
          </div>
        )}
    </div>
  );
}
