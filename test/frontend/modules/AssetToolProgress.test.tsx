// 阶段切换必须重置进度总量，不能继续展示上一阶段的满进度。修改于 2026-11-28。
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { AssetToolTaskStrip } from "../../../src-ui/modules/extensions/AssetToolTaskStrip";
import type { AssetToolWorkbench } from "../../../src-ui/modules/extensions/AssetToolWorkbench";

vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => [initial, vi.fn()],
}));

function renderPhase(phase: string, done: number, total: number | null) {
  const model = {
    selected: [],
    ranges: [],
    activeCount: 1,
    excludedCount: 0,
    running: {
      id: "extract",
      kind: "aux-run",
      status: "running",
      phase,
      done,
      total,
      message: "正在处理",
      canCancel: true,
      result: null,
    },
  } as unknown as AssetToolWorkbench;
  return renderToStaticMarkup(AssetToolTaskStrip({ model }));
}

describe("资产工具的阶段进度", () => {
  it("提取计数结束后，校验和清理显示自己的未知总量", () => {
    const extracting = renderPhase("extract", 2, 2);
    expect(extracting).toContain('aria-valuenow="100"');
    for (const phase of ["validate", "cleanup"]) {
      const markup = renderPhase(phase, 0, null);
      expect(markup).toContain("当前阶段：");
      expect(markup).toContain("总量未知");
      expect(markup).not.toContain('aria-valuenow="100"');
      expect(markup).not.toContain("已完成");
      expect(markup).toContain("aria-valuetext=");
    }
  });

  it("提交阶段的数量是实际文件数，不沿用图片数量", () => {
    const markup = renderPhase("commit", 3, 5);
    expect(markup).toContain("当前阶段：");
    expect(markup).toContain("3 / 5");
    expect(markup).toContain('aria-valuenow="60"');
  });
});
