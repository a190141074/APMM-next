// Modified by OpenAI - 2026-12-10
// 设置页同时展示已激活资料和可用更新，失败不隐藏当前资料。创建日期：2026-12-10。
import { expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { WorkspaceSnapshot } from "../../../src-ui/core/ipc/generated/WorkspaceSnapshot";
const state = vi.hoisted(() => ({ error: "", update: true }));
vi.mock("../../../src-ui/core/services/app", () => ({
  appService: { native: true },
}));
vi.mock("../../../src-ui/hooks/useApp", () => ({
  useActions: () => ({
    api: { settings: vi.fn(), chooseFiles: vi.fn() },
    act: vi.fn(),
    busy: false,
    notice: "",
  }),
}));
vi.mock("../../../src-ui/hooks/useResourceIndex", () => ({
  useResourceIndex: () => ({
    data: {
      revision: "catalog-a",
      sequence: 1,
      resourceCount: 307,
      lastCheckedAt: 1796860000,
      ...(state.update
        ? {
            availableRevision: "catalog-b",
            update: { revision: "catalog-b", bytes: 512 },
          }
        : {}),
    },
    checking: false,
    updating: false,
    error: state.error,
    check: vi.fn(),
    update: vi.fn(),
    importZip: vi.fn(),
  }),
}));
import { ResourceIndexSettings } from "../../../src-ui/modules/ResourceIndexSettings";
const snapshot = {
  catalog: { revision: "catalog-a" },
  settings: { resourceIndexAutoCheck: true, resourceIndexIntervalMinutes: 60 },
} as unknown as WorkspaceSnapshot;
const render = () =>
  renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <ResourceIndexSettings snapshot={snapshot} />
    </QueryClientProvider>,
  );
it("资源索引展示修订、资源数和独立更新入口", () => {
  const html = render();
  expect(html).toContain("catalog-a");
  expect(html).toContain("307");
  expect(html).toContain("catalog-b");
  expect(html).toContain("检查资源索引更新");
  expect(html).toContain("一键更新索引");
  expect(html).toContain("导入离线索引 ZIP");
  expect(html).toContain('aria-label="自动检查资源索引更新"');
  expect(html).toContain('aria-label="资源索引检查间隔（分钟）"');
});
it("检查失败准确显示错误并保留当前已安装的目录", () => {
  state.error = "索引更新源尚未配置";
  state.update = false;
  const html = render();
  expect(html).toContain("catalog-a");
  expect(html).toContain('role="alert"');
  expect(html).toContain("索引更新源尚未配置");
  expect(html).not.toContain("当前已是最新");
  state.error = "";
  state.update = true;
});
