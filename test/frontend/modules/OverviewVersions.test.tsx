import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { IPC } from "../../../src-ui/core/ipc/commands";
vi.mock("../../../src-ui/core/services/overview", () => ({
  overviewService: { apx: vi.fn() },
}));
import { OverviewVersions } from "../../../src-ui/modules/OverviewVersions";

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
});
