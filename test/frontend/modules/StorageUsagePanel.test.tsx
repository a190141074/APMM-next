import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
vi.mock("../../../src-ui/core/services/app", () => ({ call: vi.fn() }));
import { StorageUsagePanel } from "../../../src-ui/modules/StorageUsagePanel";

function render(data?: unknown, error?: Error) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, retryOnMount: false } },
  });
  if (data) client.setQueryData(["storage_usage"], data);
  if (error)
    client
      .getQueryCache()
      .build(client, { queryKey: ["storage_usage"] })
      .setState({ status: "error", error });
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <StorageUsagePanel />
    </QueryClientProvider>,
  );
  client.clear();
  return html;
}
describe("存储只读总览", () => {
  it("加载时明确告知扫描尚未完成", () => {
    expect(render()).toContain("正在统计存储空间");
  });
  it("空结果与读取错误不会显示为零占用成功", () => {
    expect(render({ entries: [], bytes: 0, files: 0 })).toContain(
      "没有可统计的位置",
    );
    expect(render(undefined, new Error("读取失败"))).toContain("读取失败");
  });
  it("显示保护、部分错误与链接跳过，并提供有名称的打开按钮", () => {
    const html = render({
      bytes: 1536,
      files: 1,
      entries: [
        {
          category: "vault",
          label: "Vault 资源库",
          owner: "用户资源",
          rebuildable: false,
          protected: true,
          bytes: 1536,
          files: 1,
          errorCount: 1,
          errors: ["子目录读取失败"],
          skippedLinks: 2,
          overlapRoots: 0,
          locations: [
            { path: "B:/fixture/vault", state: "ready", canReveal: true },
          ],
        },
      ],
    });
    expect(html).toContain("1.5 KiB");
    expect(html).toContain("受保护");
    expect(html).toContain("子目录读取失败");
    expect(html).toContain("跳过链接 2");
    expect(html).toContain('aria-label="打开 Vault 资源库 位置"');
    expect(html).not.toContain("清理");
  });
  it("缺少可打开位置时禁用按钮并显示状态", () => {
    const html = render({
      bytes: 0,
      files: 0,
      entries: [
        {
          category: "logs",
          label: "日志",
          owner: "应用诊断",
          rebuildable: false,
          protected: true,
          bytes: 0,
          files: 0,
          errorCount: 0,
          errors: [],
          skippedLinks: 0,
          overlapRoots: 0,
          locations: [
            { path: "B:/missing", state: "missing", canReveal: false },
          ],
        },
      ],
    });
    expect(html).toContain("未生成或已不存在");
    expect(html).toContain("disabled");
  });
});
