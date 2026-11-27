// 失败导出必须重试原任务，避免界面把导出降为缓存提取。修改日期：2026-11-27。
import { isValidElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { AssetToolTaskStrip } from "../../../src-ui/modules/extensions/AssetToolTaskStrip";
import type { AssetToolWorkbench } from "../../../src-ui/modules/extensions/AssetToolWorkbench";

vi.mock("react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("react")>()),
  useState: (initial: unknown) => [initial, vi.fn()],
}));

function retryButton(node: ReactNode): { onClick: () => unknown } | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = retryButton(child);
      if (found) return found;
    }
  }
  if (!isValidElement<{ children?: ReactNode; onClick?: () => unknown }>(node))
    return undefined;
  const children = node.props.children;
  if (
    node.type === "button" &&
    Array.isArray(children) &&
    children.includes("重试失败项")
  )
    return node.props as { onClick: () => unknown };
  return retryButton(children);
}

describe("工作台失败项重试", () => {
  it("导出部分失败交回原始任务身份，由宿主保留目标目录、图集选项和失败范围", () => {
    const retry = vi.fn();
    const oldExtractionRetry = vi.fn();
    const model = {
      selected: [],
      ranges: [],
      activeCount: 0,
      excludedCount: 0,
      canRun: true,
      latest: {
        id: "failed-export",
        kind: "aux-export",
        status: "failed",
        message: "部分导出失败",
        total: 2,
        done: 1,
        canRetry: true,
        result: {
          status: "partial",
          failedIds: ["ui-source"],
          errors: [{ id: "ui-source", name: "UI", message: "复制失败" }],
        },
      },
      retry,
      retryFailed: oldExtractionRetry,
    } as unknown as AssetToolWorkbench;
    const control = retryButton(AssetToolTaskStrip({ model }));
    expect(control).toBeDefined();
    control!.onClick();
    expect(retry).toHaveBeenCalledExactlyOnceWith("failed-export");
    expect(oldExtractionRetry).not.toHaveBeenCalled();
  });
});
