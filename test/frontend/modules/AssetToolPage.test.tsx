import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
vi.stubGlobal("localStorage", { getItem: () => null, setItem: vi.fn() });
const state = vi.hoisted(() => ({ native: false }));
vi.mock("../../../src-ui/core/services/app", () => ({
  appService: {
    get native() {
      return state.native;
    },
    command: vi.fn(),
    task: vi.fn(),
    image: vi.fn((path: string) => path),
  },
}));
vi.mock("../../../src-ui/hooks/useApp", () => ({
  useBackend: () => ({
    data: { installed: true, version: "0.1.1" },
    refetch: vi.fn(),
    isFetching: false,
  }),
  useTasks: () => ({ data: [] }),
  useWorkspace: () => ({ data: { gameDir: "D:/game" } }),
  useActions: () => ({ act: vi.fn(), busy: false, notice: "" }),
  useImage: () => (path: string) => path,
}));
import { AssetToolPage } from "../../../src-ui/modules/extensions/AssetToolPage";
import { AssetToolPreview } from "../../../src-ui/modules/extensions/AssetToolPreview";
import type { AssetToolWorkbench } from "../../../src-ui/modules/extensions/AssetToolWorkbench";
import { appService } from "../../../src-ui/core/services/app";

describe("资产工作台页面", () => {
  beforeEach(() => {
    state.native = false;
    vi.clearAllMocks();
  });
  it("主页面始终提供分类、结果、原图三个工作区，不退化为设置表单", () => {
    const html = renderToStaticMarkup(
      <QueryClientProvider client={new QueryClient()}>
        <AssetToolPage onOpenMarket={() => {}} />
      </QueryClientProvider>,
    );
    expect(html).toContain('aria-label="分类与提取范围"');
    expect(html).toContain('aria-label="图片资源结果"');
    expect(html).toContain('aria-label="原图预览与信息"');
    expect(html).toContain("扫描全部图片（较慢）");
    expect(html).toContain("加载所选范围");
    expect(html).toContain("提取所选范围");
    expect(html).toContain("尚未全量扫描");
    expect(html).not.toContain("先手动扫描游戏目录");
    expect(html).toContain("独立素材为主");
    expect(html).not.toContain("已安装文件");
  });
  it("只有旧工作台能力的插件提示升级，不把范围按钮展示为可用", () => {
    state.native = true;
    const client = new QueryClient();
    client.setQueryData(["asset-workbench", "check"], { supported: true, needsScan: true });
    const html = renderToStaticMarkup(
      <QueryClientProvider client={client}><AssetToolPage onOpenMarket={() => {}} /></QueryClientProvider>,
    );
    expect(html).toContain("按范围直接加载和提取");
    expect(html).toContain("升级");
    expect(appService.task).not.toHaveBeenCalled();
  });
  it("旧插件保留基础操作并明确要求升级，不伪装工作台扫描可用", () => {
    state.native = true;
    const client = new QueryClient();
    client.setQueryData(["asset-workbench", "check"], {
      supported: false,
      needsScan: false,
      message: "当前插件需要升级",
    });
    const html = renderToStaticMarkup(
      <QueryClientProvider client={client}>
        <AssetToolPage onOpenMarket={() => {}} />
      </QueryClientProvider>,
    );
    expect(html).toContain("旧版基础操作");
    expect(html).toContain("提取分类原图");
    expect(html).toContain("去插件市场升级");
    expect(appService.task).not.toHaveBeenCalled();
  });
  it("原图查看直接读取完整 PNG，不调用缩略图通道", () => {
    const model = {
      focus: {
        id: "ui-a",
        name: "Window_Icon",
        kind: "fgui-sprite",
        category: "ui",
        section: "",
        entityId: null,
        entityName: null,
        resourceKey: null,
        canonical: null,
        packageName: "Window",
        width: 256,
        height: 128,
        status: "ready",
        imagePath: "D:/data/assets/outimg/workbench/ui-a.png",
        sha256: "source-hash",
        atlasId: null,
        diagnostic: null,
      },
      data: { sourceVersion: "game-a" },
      canRun: true,
    } as unknown as AssetToolWorkbench;
    const html = renderToStaticMarkup(<AssetToolPreview model={model} />);
    expect(html).toContain("无损 PNG");
    expect(html).toContain("256 × 128 px");
    expect(appService.image).toHaveBeenCalledWith(
      "D:/data/assets/outimg/workbench/ui-a.png",
      false,
      "source-hash",
    );
  });
});
