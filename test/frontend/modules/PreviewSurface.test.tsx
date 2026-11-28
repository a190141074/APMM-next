// 磨砂只改变展示表面，原 PNG 与缩放组件仍复用同一个图片元素。修改于 2026-11-29。
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PanZoomImage } from "../../../src-ui/shared/PanZoomImage";

vi.mock("../../../src-ui/hooks/useApp", () => ({
  useImage: () => (path: string) => path,
}));

describe("透明 PNG 预览表面", () => {
  it("默认使用磨砂背景，并提供透明度检查背景而不复制或改写图片", () => {
    const html = renderToStaticMarkup(
      <PanZoomImage path="/original-alpha.png" label="透明素材" />,
    );
    expect(html).toContain("preview-surface-glass");
    expect(html).toContain('aria-label="磨砂背景"');
    expect(html).toContain('aria-label="棋盘背景"');
    expect(html).toContain('aria-label="浅色背景"');
    expect(html).toContain('aria-label="深色背景"');
    expect(html.match(/<img /g)).toHaveLength(1);
    expect(html).toContain('src="/original-alpha.png"');
    expect(html).not.toContain("<canvas");
  });
});
