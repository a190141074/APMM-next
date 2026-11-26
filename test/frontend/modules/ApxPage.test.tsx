import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const fixture = vi.hoisted(() => ({
  status: {} as Record<string, unknown>,
}));
vi.mock("../../../src-ui/hooks/useApp", () => ({
  useBackend: () => ({
    data: fixture.status,
    isPending: false,
    refetch: vi.fn(),
  }),
  useTasks: () => ({ data: [] }),
  useWorkspace: () => ({ data: { settings: { pluginPlatform: "CN_STEAM" } } }),
  useActions: () => ({ api: {}, act: vi.fn(), busy: false, notice: "" }),
}));
import { ApxPage } from "../../../src-ui/modules/ApxPage";

describe("APX 渠道页版本信息", () => {
  beforeEach(() => {
    fixture.status = {
      localGameVersion: "3.3.0",
      localVersionSource: "catalog_3.3.0.hash",
      localPluginVersion: "1.9.0",
      remoteVersion: "2.0.0",
      remoteGameVersion: "3.3.0",
      remoteGeneratedAt: "2026-11-18T16:40:20+08:00",
      installedFiles: 1,
      totalFiles: 3,
      totalBytes: 300,
      files: [],
    };
  });

  it("同时展示远端补丁版本、清单时间和适配游戏版本", () => {
    const html = renderToStaticMarkup(<ApxPage />);
    expect(html).toContain("远端补丁版本");
    expect(html).toContain("v2.0.0");
    expect(html).toContain(
      "适配游戏 3.3.0 · 清单生成 2026-11-18T16:40:20+08:00",
    );
    expect(html).toContain("待更新");
  });

  it("远端没有更高版本时不提示更新", () => {
    fixture.status.localPluginVersion = "2.0.0";
    fixture.status.remoteVersion = "1.9.0";
    fixture.status.installedFiles = 3;
    const html = renderToStaticMarkup(<ApxPage />);
    expect(html).toContain("已安装");
    expect(html).not.toContain("待更新");
  });
});
