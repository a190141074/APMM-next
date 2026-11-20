import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const state = vi.hoisted(() => ({
  preview: { installed: false, valid: false } as Record<string, unknown>,
}));
vi.mock("../core/services/app", () => ({ appService: { native: true } }));
vi.mock("../hooks/useApp", () => ({
  useBackend: (command: string) => ({
    data:
      command === "ui_preview_status" ? state.preview : { installed: false },
    isPending: false,
    isFetching: false,
  }),
  useTasks: () => ({ data: [] }),
  useWorkspace: () => ({ data: { gameDir: null } }),
  useActions: () => ({ act: vi.fn(), busy: false, notice: "" }),
}));

import { PluginMarketPage } from "./PluginMarketPage";
import { UiPreviewPage } from "./UiPreviewPage";
import { labels } from "../core/domain/resources";

function render(page: React.ReactNode) {
  return renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      {page}
    </QueryClientProvider>,
  );
}

describe("插件市场与调试入口", () => {
  beforeEach(() => {
    state.preview = { installed: false, valid: false };
  });

  it("市场集中展示两种插件的安装与管理入口", () => {
    const html = render(<PluginMarketPage onOpenPreview={() => {}} />);
    expect(labels.auxiliary).toBe("插件市场");
    expect(html).toContain("APMM 资产工具");
    expect(html).toContain("游戏 UI 预览");
    expect(html).toContain("安装本地 ZIP");
    expect(html).toContain("下载安装");
    expect(html).toContain("开始提取");
    expect(html).toContain("检查资源");
    expect(html).toContain("tabs-underline");
  });

  it("未安装时调试页只提供市场入口且不创建预览框架", () => {
    const html = render(<UiPreviewPage onOpenMarket={() => {}} />);
    expect(html).toContain("去插件市场");
    expect(html).toContain("尚未安装预览插件");
    expect(html).not.toContain("<iframe");
    expect(html).not.toContain("安装本地 ZIP");
    expect(html).not.toContain("卸载插件");
  });

  it("通过验证后调试页挂载受控 iframe 和主题选择器", () => {
    state.preview = {
      installed: true,
      valid: true,
      version: "1.0.0",
      entrypoint:
        "http://apmm-preview.localhost/0123456789abcdef0123456789abcdef/viewer/index.html",
    };
    const html = render(<UiPreviewPage onOpenMarket={() => {}} />);
    expect(html).toContain("<iframe");
    expect(html).toContain('sandbox="allow-scripts"');
    expect(html).toContain('aria-label="预览内容"');
    expect(html).toContain('class="select-trigger');
    expect(html).not.toContain("安装本地 ZIP");
  });
});
