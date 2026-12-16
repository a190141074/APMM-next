import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { IPC } from "../../../src-ui/core/ipc/commands";
vi.mock("../../../src-ui/core/services/overview", () => ({
  overviewService: { apx: vi.fn() },
}));
vi.mock("../../../src-ui/hooks/useApp", () => ({
  useActions: () => ({ api: {}, act: vi.fn(), notice: "" }),
  useImage: vi.fn(),
}));
import { OverviewVersions } from "../../../src-ui/modules/OverviewVersions";
import { OverviewPage } from "../../../src-ui/modules/OverviewPage";

describe("总览 APX 版本卡", () => {
  it("主版本位置仅显示补丁版本，保留更新状态", () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData([IPC.plugin_status, { platform: "CN_STEAM" }], {
      platformLabel: "Steam 国服",
      localPluginVersion: "1.0.0",
      remoteVersion: "2.0.0",
      remoteGeneratedAt: "2026-11-18T16:40:20+08:00",
      installedFiles: 1,
      totalFiles: 3,
      directoryError: null,
      error: null,
      files: [],
    });

    const markup = renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <OverviewVersions
          version="0.4.13"
          platform="CN_STEAM"
          navigate={() => {}}
        />
      </QueryClientProvider>,
    );

    expect(markup).toContain("<small>v2.0.0</small>");
    expect(markup).not.toContain("清单生成");
    expect(markup).not.toContain("2026-11-18T16:40:20+08:00");
    expect(markup).toContain("待更新");
    expect(markup).not.toContain("<small>v1.0.0</small>");
    expect(markup).not.toContain("版本待确认");
    queryClient.clear();
  });

  it.each([
    ["2.0.0", "2.0.0"],
    ["2.0.0", "1.9.0"],
  ])("本地 %s 与远端 %s 不显示更新提醒", (local, remote) => {
    const queryClient = new QueryClient();
    queryClient.setQueryData([IPC.plugin_status, { platform: "CN_STEAM" }], {
      platformLabel: "Steam 国服",
      localPluginVersion: local,
      remoteVersion: remote,
      remoteGeneratedAt: "2026-11-18T16:40:20+08:00",
      installedFiles: 3,
      totalFiles: 3,
      directoryError: null,
      error: null,
      files: [],
    });
    const markup = renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <OverviewVersions
          version="0.4.14"
          platform="CN_STEAM"
          navigate={() => {}}
        />
      </QueryClientProvider>,
    );
    expect(markup).toContain(`<small>v${remote}</small>`);
    expect(markup).toContain("已安装");
    expect(markup).not.toContain("待更新");
    expect(markup).not.toContain("version-state update");
    queryClient.clear();
  });

  it("已安装 Steam APX 时显示两条缓存清单中的最新渠道", () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData([IPC.plugin_status, { platform: "CN_STEAM" }], {
      platform: "CN_STEAM",
      platformLabel: "Steam 国服",
      localPluginVersion: "1.8.0",
      localPluginPlatform: "CN_STEAM",
      remoteVersion: "2.0.0",
      updateCheckCompleted: true,
      updateNotPublished: false,
      updateCheckError: null,
      directoryError: null,
      error: null,
      files: [],
    });
    queryClient.setQueryData(
      [IPC.plugin_status, { platform: "CN_STEAM_TEST" }],
      {
        platform: "CN_STEAM_TEST",
        platformLabel: "Steam 国服测试版",
        remoteVersion: "2.1.0",
        updateCheckCompleted: true,
        updateNotPublished: false,
        updateCheckError: null,
        directoryError: null,
        error: null,
        files: [],
      },
    );

    const markup = renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <OverviewVersions
          version="0.4.31"
          platform="CN_TAPTAP"
          navigate={() => {}}
        />
      </QueryClientProvider>,
    );

    expect(markup).toContain("Steam 国服测试版 v2.1.0 可更新");
    expect(markup).toContain("当前安装 Steam 国服 v1.8.0");
    expect(markup).toContain("切换渠道后由玩家手动安装");
    queryClient.clear();
  });

  it("没有 Steam APX 安装收据时不显示 Steam 更新提醒", () => {
    const queryClient = new QueryClient();
    for (const platform of ["CN_STEAM", "CN_STEAM_TEST"])
      queryClient.setQueryData([IPC.plugin_status, { platform }], {
        platform,
        remoteVersion: "5.0.0",
        updateCheckCompleted: true,
        directoryError: null,
        error: null,
        files: [],
      });
    const markup = renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <OverviewVersions
          version="0.4.31"
          platform="CN_TAPTAP"
          navigate={() => {}}
        />
      </QueryClientProvider>,
    );
    expect(markup).not.toContain("overview-steam-update");
    queryClient.clear();
  });
});

describe("总览 APX 主入口", () => {
  const snapshot = {
    version: "0.4.30",
    settings: { pluginPlatform: "CN_STEAM" },
    resources: [],
  } as never;

  function renderMainAction(status: Record<string, unknown>) {
    const queryClient = new QueryClient();
    queryClient.setQueryData([IPC.plugin_status, { platform: "CN_STEAM" }], {
      platformLabel: "Steam 国服",
      directoryError: null,
      error: null,
      files: [],
      ...status,
    });
    const markup = renderToStaticMarkup(
      <QueryClientProvider client={queryClient}>
        <OverviewPage
          snapshot={snapshot}
          running={0}
          native
          navigate={() => {}}
        />
      </QueryClientProvider>,
    );
    queryClient.clear();
    return markup;
  }

  it("已安装时移除安装待办，直接进入 Mod 管理", () => {
    const markup = renderMainAction({
      localPluginVersion: "1.0.0",
      remoteVersion: "1.0.0",
      installedFiles: 3,
      totalFiles: 3,
    });
    expect(markup).toContain("APX 已就绪，可直接管理 Mod。");
    expect(markup).toContain("1. 管理 Mod");
    expect(markup).not.toContain("安装 APX");
  });

  it("未安装时保留渠道与版本适配入口", () => {
    const markup = renderMainAction({
      localPluginVersion: null,
      remoteVersion: "1.0.0",
      installedFiles: 0,
      totalFiles: 3,
    });
    expect(markup).toContain("安装 APX 插件");
    expect(markup).toContain("确认适配版本后安装");
    expect(markup).toContain("2. 管理 Mod");
  });
});
