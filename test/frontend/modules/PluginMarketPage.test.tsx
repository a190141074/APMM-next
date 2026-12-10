// 市场版本与详情入口覆盖三类插件。修改日期：2026-11-28。
// Modified by OpenAI - 2026-12-10。未发布插件保留本地管理，在线入口显示敬请期待。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const state = vi.hoisted(() => ({
  preview: { installed: false, valid: false } as Record<string, unknown>,
  asset: { installed: false } as Record<string, unknown>,
  native: true,
}));
vi.mock("../../../src-ui/core/services/app", () => ({
  appService: {
    get native() {
      return state.native;
    },
  },
}));
vi.mock("../../../src-ui/hooks/useApp", () => ({
  useBackend: (command: string) => ({
    data: command === "ui_preview_status" ? state.preview : state.asset,
    isPending: false,
    isFetching: false,
  }),
  useTasks: () => ({ data: [] }),
  useWorkspace: () => ({ data: { gameDir: null } }),
  useActions: () => ({ act: vi.fn(), busy: false, notice: "" }),
}));

import { PluginMarketPage } from "../../../src-ui/modules/PluginMarketPage";
import { UiPreviewPage } from "../../../src-ui/modules/UiPreviewPage";
import { labels } from "../../../src-ui/core/domain/resources";
import type { ExtensionManifest } from "../../../src-ui/core/ipc/generated/ExtensionManifest";
import { extensionInventoryKey } from "../../../src-ui/hooks/useExtensions";

function render(page: React.ReactNode, manifests: ExtensionManifest[] = []) {
  const client = new QueryClient();
  client.setQueryData(extensionInventoryKey, manifests);
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>{page}</QueryClientProvider>,
  );
}

describe("插件市场与调试入口", () => {
  beforeEach(() => {
    state.preview = { installed: false, valid: false };
    state.asset = { installed: false };
    state.native = true;
  });

  it("市场集中展示两种插件的安装与管理入口", () => {
    const html = render(<PluginMarketPage />);
    expect(labels.auxiliary).toBe("插件市场");
    expect(html).toContain("APMM 资产工具");
    expect(html).toContain("游戏 UI 预览");
    expect(html).toContain("安装本地 ZIP");
    expect(html).toContain("敬请期待");
    expect(html).toContain("插件仍在开发中，暂未发布下载。");
    expect(html).not.toContain("版本待检查");
    expect(html).not.toContain("下载安装");
    expect(html).not.toContain("检查更新");
    expect(html).not.toContain("工具操作与管理");
    expect(html).not.toContain("开始提取");
    expect(html).not.toContain("检查资源");
    expect(html).not.toContain("打开预览");
    expect(html).toContain("tabs-underline");
  });

  it("按功能分组展示插件并保留卡片式安装入口", () => {
    const html = render(<PluginMarketPage />);
    expect(html).toContain('aria-label="资源处理插件"');
    expect(html).toContain('aria-label="界面预览插件"');
    expect(html).toContain("敬请期待");
    expect(html).toContain("游戏 UI 预览");
  });
  it("声明整个市场为 ZIP 拖放目标并提示自动识别签名插件", () => {
    const html = render(<PluginMarketPage />);
    expect(html).toContain('data-plugin-drop-zone="true"');
    expect(html).toContain("把插件 ZIP 拖到此处即可自动识别并安装");
  });
  it("浏览器市场保留本地管理，未发布插件的在线入口不可操作", () => {
    state.native = false;
    const html = render(<PluginMarketPage />);
    expect(html).toContain(
      "浏览器模拟：安装、更新、卸载和清单导入只影响当前页面",
    );
    for (const label of [
      "导入插件清单",
      "本地 ZIP",
      "安装本地 ZIP",
    ]) {
      const buttons = html.match(/<button[^>]*>[\s\S]*?<\/button>/g) || [];
      const matching = buttons.filter((button) => button.includes(label));
      expect(matching.length).toBeGreaterThan(0);
      expect(matching.every((button) => !button.includes("disabled"))).toBe(
        true,
      );
    }
    const pending = (html.match(/<button[^>]*>[\s\S]*?<\/button>/g) || [])
      .filter((button) => button.includes("敬请期待"));
    expect(pending).toHaveLength(2);
    expect(pending.every((button) => button.includes("disabled"))).toBe(true);
  });
  it("未发布插件只展示本地已装版本，不提示远端可下载更新", () => {
    state.asset = {
      installed: true,
      version: "0.1.0",
      availableVersion: "0.2.0",
    };
    const html = render(<PluginMarketPage />);
    expect(html).toContain("敬请期待");
    expect(html).not.toContain("有更新");
    expect(html).toContain("0.1.0");
    expect(html).not.toContain("0.2.0");
  });
  it("远端较旧不将已安装插件标记为有更新", () => {
    state.asset = {
      installed: true,
      version: "0.2.0",
      availableVersion: "0.1.0",
    };
    expect(render(<PluginMarketPage />)).not.toContain("有更新");
  });

  it("三类插件保留详情与本地已装版本，未发布插件不显示可用版本", () => {
    state.asset = {
      installed: true,
      version: "0.1.0",
      availableVersion: "0.2.0",
    };
    state.preview = { installed: true, valid: true, version: "1.2.0" };
    const html = render(<PluginMarketPage />, [
      {
        apiVersion: 1,
        id: "studio.details",
        name: "详情插件",
        author: "作者",
        description: "简短介绍",
        version: "2.0.0",
        contributes: { sidebar: [], settings: [] },
      },
    ]);
    for (const title of ["APMM 资产工具", "游戏 UI 预览", "详情插件"]) {
      expect(html).toContain(`aria-label="${title}详情"`);
    }
    const cards = html.match(/<article\b[^>]*>[\s\S]*?<\/article>/g) || [];
    expect(cards).toHaveLength(3);
    for (const [index, version] of ["0.1.0", "1.2.0", "2.0.0"].entries()) {
      const header = cards[index].match(/<header>[\s\S]*?<\/header>/)?.[0];
      expect(header).toContain(`已装 v${version}`);
      expect(
        cards[index].match(/<footer>[\s\S]*?<\/footer>/)?.[0],
      ).not.toContain(version);
    }
    expect(cards[0]?.match(/<header>[\s\S]*?<\/header>/)?.[0]).not.toContain(
      "可用 v0.2.0",
    );
  });

  it("已安装的插件卡片展示元数据与卸载，插件内容由其他页面呈现", () => {
    state.asset = { installed: true, version: "0.1.0" };
    state.preview = { installed: true, valid: true };
    const html = render(<PluginMarketPage />, [
      {
        apiVersion: 1,
        id: "studio.catalog-test",
        name: "作者插件",
        author: "独立作者",
        description: "市场介绍",
        version: "1.0.0",
        contributes: {
          sidebar: [
            {
              id: "board",
              title: "插件侧栏页",
              description: null,
              icon: null,
              blocks: [{ kind: "paragraph", text: "插件页面正文" }],
            },
          ],
          settings: [],
        },
      },
    ]);
    expect(html).toContain("作者插件");
    expect(html).toContain("独立作者");
    expect(html).toContain("卸载插件");
    expect(html).toContain("导入插件清单");
    expect(html).not.toContain("插件页面正文");
    expect(html).not.toContain("开始提取");
    expect(html).not.toContain("打开预览");
    expect(html).not.toContain("<iframe");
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
