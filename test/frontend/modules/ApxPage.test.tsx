// 修改日期：2026-12-08。验证后台缓存不禁用安装按钮，前台安装仍保持互斥。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

const fixture = vi.hoisted(() => ({
  status: {} as Record<string, unknown>,
  tasks: [] as { id?: string; kind: string; status: string }[],
}));
vi.mock("../../../src-ui/hooks/useApp", () => ({
  useBackend: () => ({
    data: fixture.status,
    isPending: false,
    refetch: vi.fn(),
  }),
  useTasks: () => ({ data: fixture.tasks }),
  useWorkspace: () => ({ data: { settings: { pluginPlatform: "CN_STEAM" } } }),
  useActions: () => ({ api: {}, act: vi.fn(), busy: false, notice: "" }),
}));
import { ApxPage } from "../../../src-ui/modules/ApxPage";

describe("APX 渠道页版本信息", () => {
  beforeEach(() => {
    fixture.tasks = [];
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

  it("后台缓存保留任务中心进度但不阻塞下一次安装入口", () => {
    fixture.tasks = [{ id: "cache", kind: "apx-prefetch", status: "running" }];
    const html = renderToStaticMarkup(<ApxPage />);
    const installButton = (markup: string) =>
      markup
        .match(/<button\b[^>]*>[\s\S]*?<\/button>/g)
        ?.find((button) => button.includes("安装补丁"));
    expect(installButton(html)).toBeDefined();
    expect(installButton(html)).not.toContain("disabled");
    fixture.tasks = [{ id: "install", kind: "apx-install", status: "queued" }];
    const waiting = renderToStaticMarkup(<ApxPage />);
    expect(installButton(waiting)).toContain("disabled");
  });
});
