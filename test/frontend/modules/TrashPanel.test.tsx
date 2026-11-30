// 修改记录：2026-11-26，覆盖恢复完成但隔离副本仍待收尾的状态。
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
vi.mock("../../../src-ui/core/services/app", () => ({ call: vi.fn() }));
// 服务端渲染不挂载 Portal；此处只核对传入对话框的内容与操作约束。
vi.mock("../../../src-ui/shared/Ui", () => ({
  Modal: ({
    role,
    title,
    children,
  }: {
    role: "alertdialog";
    title: string;
    children: ReactNode;
  }) => (
    <div role={role} aria-label={title}>
      {children}
    </div>
  ),
}));
import {
  TrashPanel,
  TrashRestoreConfirmation,
} from "../../../src-ui/modules/TrashPanel";
const row = {
  id: "record-1",
  sourceName: "候选.png",
  slot: {
    category: "cursor",
    heroId: "cursor",
    sectionKey: "cursor",
    canonical: "cursor_up",
  },
  originalPath: "B:/vault/file.png",
  status: "cleanup-pending",
  bytes: 12,
  removedAt: 1,
  wasActive: true,
  sharedReferences: 0,
  error: "文件被占用，请关闭使用该文件的程序后重试",
  canRestore: true,
  canRetryCleanup: true,
};
function render(rows: unknown[]) {
  const client = new QueryClient();
  client.setQueryData(["candidate_trash_list"], rows);
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <TrashPanel />
    </QueryClientProvider>,
  );
  client.clear();
  return html;
}
describe("候选回收维护面板", () => {
  it("空记录明确显示且不提供任意路径清理", () => {
    expect(render([])).toContain("暂无候选回收记录");
  });
  it("已提交待清理可见且错误给出重试条件", () => {
    const html = render([row]);
    expect(html).toContain("已移除，待收尾");
    expect(html).toContain("文件被占用");
    expect(html).toContain("B:/vault/file.png");
    expect(html).toContain('aria-label="恢复 候选.png"');
    expect(html).toContain("重试收尾");
  });
  it("恢复确认写明恢复位置及不会覆盖冲突文件", () => {
    const html = renderToStaticMarkup(
      <TrashRestoreConfirmation
        record={row}
        pending={false}
        canRestore
        returnFocus={() => null}
        onConfirm={() => {}}
        onCancel={() => {}}
      />,
    );
    expect(html).toContain('role="alertdialog"');
    expect(html).toContain("确认恢复候选");
    expect(html).toContain("B:/vault/file.png");
    expect(html).toContain("不会覆盖不同内容");
  });
  it("已恢复待收尾保留独立重试入口", () => {
    const html = render([
      {
        ...row,
        status: "restored-pending-cleanup",
        canRestore: false,
        canRetryCleanup: true,
      },
    ]);
    expect(html).toContain("已恢复，隔离副本待收尾");
    expect(html).toContain("重试收尾");
    expect(html).not.toContain("restored-pending-cleanup");
  });
});
