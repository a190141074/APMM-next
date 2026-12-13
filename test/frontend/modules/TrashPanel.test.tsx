// 服务端渲染保留真实查询和按钮回调，只在 IPC 边界替换文件操作。
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Children, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { call } from "../../../src-ui/core/services/app";
import type { TrashRecord } from "../../../src-ui/core/services/candidateTrash";
import { TrashPanel } from "../../../src-ui/modules/TrashPanel";

vi.mock("../../../src-ui/core/services/app", () => ({ call: vi.fn() }));

const row: TrashRecord = {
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
const ready = {
  ...row,
  status: "ready",
  error: null,
  canRetryCleanup: false,
};
const client = new QueryClient({
  defaultOptions: { queries: { refetchOnMount: false } },
});
const recordsKey = ["candidate_trash_list"];

afterEach(() => {
  client.clear();
  vi.restoreAllMocks();
  vi.mocked(call).mockReset();
});

function render(rows?: TrashRecord[]) {
  if (rows) client.setQueryData(recordsKey, rows);
  const buttons: {
    label: string;
    slotId?: string;
    disabled: boolean;
    click: () => void;
  }[] = [];
  function visit(node: ReactNode) {
    if (
      !isValidElement<{
        children?: ReactNode;
        "aria-label"?: string;
        "aria-describedby"?: string;
        disabled: boolean;
        onClick: () => void;
      }>(node)
    )
      return;
    if (node.type === "button") {
      buttons.push({
        label: node.props["aria-label"] ?? String(node.props.children),
        slotId: node.props["aria-describedby"],
        disabled: node.props.disabled,
        click: node.props.onClick,
      });
    }
    Children.forEach(node.props.children, visit);
  }
  function Probe() {
    const panel = TrashPanel();
    visit(panel);
    return panel;
  }
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <Probe />
    </QueryClientProvider>,
  );
  function button(label: string, slotId?: string) {
    const matches = buttons.filter(
      (item) => item.label === label && (!slotId || item.slotId === slotId),
    );
    expect(matches).toHaveLength(1);
    return matches[0];
  }
  return { html, button };
}

describe("候选回收维护面板", () => {
  it("空记录仅保留刷新入口", () => {
    const { html } = render([]);
    expect(html).toContain("暂无候选回收记录");
    expect(html.match(/<button /g)).toHaveLength(1);
    expect(html).toContain("刷新回收记录");
  });

  it("详情默认折叠，文件、原槽位、状态和恢复按钮直接可见", () => {
    const { html, button } = render([ready]);
    const [list, details] = html.split("<details>");
    expect(list).toContain("候选.png");
    expect(list).toContain("原槽位 cursor_up");
    expect(list).toContain('role="status">可恢复</span>');
    expect(list).toContain('aria-label="恢复 候选.png"');
    expect(list).toContain("不会覆盖不同内容的文件，也不会自动应用到游戏");
    expect(button("恢复 候选.png").disabled).toBe(false);
    expect(html).not.toMatch(/alertdialog|确认恢复|恢复前需确认|>重试收尾</);
    expect(details).toContain("详情</summary>");
    expect(details).toContain("B:/vault/file.png");
    expect(details).toContain("12 B · 移除时共享引用 0 · 移除时正在应用");
    expect(details).not.toContain("<button");
    expect(call).not.toHaveBeenCalled();
  });

  it("同名候选用槽位区分，只恢复所选行，其他行不能并发提交", async () => {
    const second = {
      ...ready,
      id: "record-2",
      slot: { ...ready.slot, canonical: "cursor_down" },
    };
    vi.mocked(call).mockResolvedValue(undefined);
    const { html, button } = render([ready, second]);
    expect(html).toContain(
      'id="trash-slot-record-2">原槽位 cursor_down</span>',
    );
    button("恢复 候选.png", "trash-slot-record-2").click();
    button("恢复 候选.png", "trash-slot-record-1").click();
    await vi.waitFor(() => expect(client.isMutating()).toBe(0));
    expect(call).toHaveBeenCalledExactlyOnceWith("candidate_trash_restore", {
      id: second.id,
    });
  });

  it("回读失败时旧记录不能写入，手动刷新可重新读取", async () => {
    client.setQueryData(recordsKey, [row]);
    await expect(
      client.fetchQuery({
        queryKey: recordsKey,
        queryFn: async () => {
          throw new Error("读取失败");
        },
      }),
    ).rejects.toThrow("读取失败");
    const { html, button } = render();
    expect(html).toContain("无法核对回收记录，请刷新后重试。读取失败");
    for (const label of ["恢复 候选.png", "重试收尾"]) {
      expect(button(label).disabled).toBe(true);
      button(label).click();
    }
    expect(client.getMutationCache().getAll()).toHaveLength(0);
    vi.mocked(call).mockResolvedValueOnce([ready]);
    expect(button("刷新回收记录").disabled).toBe(false);
    button("刷新回收记录").click();
    await vi.waitFor(() => expect(client.isFetching()).toBe(0));
    expect(call).toHaveBeenCalledExactlyOnceWith("candidate_trash_list");
    expect(render().button("恢复 候选.png").disabled).toBe(false);
  });

  it("载荷校验失败时以服务端权限为准，不能显示可恢复", () => {
    const { html, button } = render([
      { ...ready, canRestore: false, error: "载荷摘要不符" },
    ]);
    expect(html).not.toContain("可恢复");
    expect(html).toContain("记录不可用");
    expect(html.split("<details>")[0]).toContain("载荷摘要不符");
    expect(button("恢复 候选.png").disabled).toBe(true);
  });

  it.each([
    ["恢复 候选.png", "candidate_trash_restore"],
    ["重试收尾", "candidate_trash_retry_cleanup"],
  ])(
    "%s 只提交本行 ID，刷新完成前拦截连点和另一操作",
    async (label, command) => {
      const invalidate = vi.spyOn(client, "invalidateQueries");
      let finish!: () => void;
      invalidate.mockReturnValueOnce(
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
      );
      vi.mocked(call).mockResolvedValue(undefined);
      const { button, html } = render([row]);
      const list = html.split("<details>")[0];
      expect(list).toContain("已移除，待收尾");
      expect(list).toContain("文件被占用");
      expect(list).toContain(">重试收尾</button>");
      expect(button(label).disabled).toBe(false);
      button(label).click();
      button(label).click();
      await vi.waitFor(() => expect(invalidate).toHaveBeenCalledTimes(3));
      button("恢复 候选.png").click();
      button("重试收尾").click();
      expect(client.isMutating()).toBe(1);
      finish();
      await vi.waitFor(() => expect(client.isMutating()).toBe(0));
      expect(call).toHaveBeenCalledExactlyOnceWith(command, { id: row.id });
      expect(invalidate.mock.calls).toEqual([
        [{ queryKey: recordsKey }],
        [{ queryKey: ["workspace"] }],
        [{ queryKey: ["storage_usage"] }],
      ]);
    },
  );

  it("恢复失败回读记录并解除提交锁，收尾仍可独立重试", async () => {
    const invalidate = vi.spyOn(client, "invalidateQueries");
    vi.mocked(call).mockRejectedValueOnce(new Error("原位置已有不同内容"));
    const { button } = render([row]);
    button("恢复 候选.png").click();
    await vi.waitFor(() => expect(client.isMutating()).toBe(0));
    expect(invalidate).toHaveBeenCalledExactlyOnceWith({
      queryKey: recordsKey,
    });
    expect(client.getMutationCache().getAll()[0].state.error).toMatchObject({
      message: "原位置已有不同内容",
    });
    button("重试收尾").click();
    await vi.waitFor(() => expect(client.isMutating()).toBe(0));
    expect(call).toHaveBeenNthCalledWith(2, "candidate_trash_retry_cleanup", {
      id: row.id,
    });
  });

  it("已恢复待收尾仅允许重试，凭据失效时也保留原因", () => {
    const restored = {
      ...row,
      status: "restored-pending-cleanup",
      canRestore: false,
    };
    const { html, button } = render([restored]);
    expect(html).toContain("已恢复，隔离副本待收尾");
    expect(button("恢复 候选.png").disabled).toBe(true);
    expect(button("重试收尾").disabled).toBe(false);
    button("恢复 候选.png").click();
    const expired = render([{ ...restored, canRetryCleanup: false }]);
    expect(expired.html.split("<details>")[0]).toContain("重试凭据已失效");
    expect(expired.button("重试收尾").disabled).toBe(true);
    expired.button("重试收尾").click();
    expect(client.getMutationCache().getAll()).toHaveLength(0);
  });
});
