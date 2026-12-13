// 浏览器入口必须呈现同一导入审查界面与可继续会话入口，不能退回旧向导或隐藏。
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
vi.mock("../../../src-ui/core/services/app", () => ({
  appService: { native: false },
}));
vi.mock("../../../src-ui/hooks/useApp", () => ({
  useActions: () => ({
    api: { native: false },
    act: vi.fn(),
    busy: false,
    notice: "",
    setNotice: vi.fn(),
  }),
  useWorkspace: () => ({ data: { resources: [] }, refetch: vi.fn() }),
  useImage: () => (path?: string) => path || "",
}));
vi.mock("../../../src-ui/core/services/importSessions", () => ({
  importSessions: { list: vi.fn() },
}));
vi.mock("../../../src-ui/shared/Ui", async (load) => ({
  ...(await load<typeof import("../../../src-ui/shared/Ui")>()),
  Modal: ({
    title,
    children,
  }: {
    title: string;
    children: React.ReactNode;
  }) => <section aria-label={title}>{children}</section>,
}));
import { PackageDialog } from "../../../src-ui/modules/PackageDialog";
import { ImportSessionsPanel } from "../../../src-ui/modules/ImportSessionsPanel";
import { DropImportDialog } from "../../../src-ui/modules/DropImportDialog";
function render(node: React.ReactNode) {
  const client = new QueryClient();
  client.setQueryData(["import-sessions"], {
    sessions: [
      {
        id: "saved-session",
        state: "review",
        createdAt: 1,
        total: 2,
        completed: 0,
      },
    ],
    errors: [],
  });
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>{node}</QueryClientProvider>,
  );
}
describe("浏览器同页导入入口", () => {
  it("图片归属入口复用审查会话并保留本页图片来源", () => {
    const html = render(
      <DropImportDialog
        paths={["/__mod/sample.png"]}
        hasPackages={false}
        onClose={() => {}}
      />,
    );
    expect(html).toContain("导入审查会话");
    expect(html).toContain("/__mod/sample.png");
    expect(html).toContain("分析并保存");
  });
  it("菜单预选 PNG 直接开始分析，拖入入口仍保留显式分析", () => {
    const menuPng = render(
      <PackageDialog
        mode="import"
        importKind="images"
        initialPaths={["/__mod/sample.png"]}
        onClose={() => {}}
      />,
    );
    expect(menuPng).toContain("正在分析 1 张 PNG");
    expect(menuPng).not.toContain("分析并保存");

    const droppedPng = render(
      <DropImportDialog
        paths={["/__mod/sample.png"]}
        hasPackages={false}
        onClose={() => {}}
      />,
    );
    expect(droppedPng).toContain("分析并保存");
  });
  it("普通导入使用桌面相同审查向导，并说明不产生真实文件", () => {
    const html = render(<PackageDialog mode="import" onClose={() => {}} />);
    expect(html).toContain("导入审查会话");
    expect(html).toContain("分析并保存");
    expect(html).toContain("刷新后清空");
    expect(html).toContain("模拟不会解密真实包");
  });
  it("资源维护显示浏览器保存的会话及恢复和结束操作", () => {
    const html = render(<ImportSessionsPanel />);
    expect(html).toContain("可继续的导入会话");
    expect(html).toContain("继续审查");
    expect(html).toContain("结束会话");
    expect(html).toContain("当前页面内存");
  });
});
