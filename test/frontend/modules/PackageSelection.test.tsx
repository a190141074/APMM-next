// 导入、导出共用真实选择树，核对层级与本地图片预览的数据入口。
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ResourceRecord } from "../../../src-ui/core/ipc/generated/ResourceRecord";

vi.mock("../../../src-ui/hooks/useApp", () => ({
  useActions: () => ({ api: { command: async () => "" } }),
  useImage: () => (path?: string | null) => path || "",
}));

import { PackageSelection } from "../../../src-ui/modules/PackageSelection";

const resource: ResourceRecord = {
  key: "hero_portrait/UT_Hero_101",
  category: "heroes",
  entityId: "101",
  entityName: "角色甲",
  nameKnown: true,
  aliases: [],
  section: "hero_portrait",
  sectionLabel: "立绘",
  resourceLabel: "原皮立绘",
  variantKey: "base",
  variantLabel: "原皮",
  variantOrder: 0,
  canonical: "UT_Hero_101",
  groupKey: "heroes/101",
  fullName: "UT_Hero_101",
  applicationSlot: "UT_Hero_101.png",
  originalUrl: null,
  originalStatus: "missing",
  files: [],
  activeHash: null,
  disabled: false,
};

function render(rows: unknown[]) {
  return renderToStaticMarkup(
    <PackageSelection
      rows={rows}
      resources={[resource]}
      selected={new Set(["first"])}
      onSelect={() => {}}
      queue=""
    />,
  );
}

describe("Mod 包选择树", () => {
  it("导出同一资源的同名候选仍显示两个独立叶项和各自预览", () => {
    const html = render([
      {
        id: "first",
        category: "heroes",
        entityId: "101",
        sectionKey: "hero_portrait",
        canonical: "UT_Hero_101",
        sourceName: "同名.png",
        previewUrl: "/vault/first.png",
      },
      {
        id: "second",
        category: "heroes",
        entityId: "101",
        sectionKey: "hero_portrait",
        canonical: "UT_Hero_101",
        sourceName: "同名.png",
        previewUrl: "/vault/second.png",
      },
    ]);
    expect(html).toContain("角色甲");
    expect(html).toContain("立绘");
    expect(html).toContain("原皮立绘 · 原皮");
    expect((html.match(/class="selection-tree-file"/g) || []).length).toBe(2);
    expect(html).toContain('src="/vault/first.png"');
    expect(html).toContain('src="/vault/second.png"');
    expect((html.match(/aria-label="选择 同名.png"/g) || []).length).toBe(2);
  });

  it("PNG 导入读取检查结果中的图片预览，错误文件不能被勾选", () => {
    const html = render([
      {
        id: "first",
        path: "B:\\imports\\valid.png",
        status: "new",
        previewUrl: "data:image/png;base64,cG5n",
        meta: {
          entityId: "101",
          sectionKey: "hero_portrait",
          canonical: "UT_Hero_101",
          sourceName: "有效.png",
        },
      },
      {
        id: "error",
        path: "B:\\imports\\bad.png",
        status: "error",
        error: "PNG 内容无效",
        meta: { sourceName: "损坏.png" },
      },
    ]);
    expect(html).toContain('src="data:image/png;base64,cG5n"');
    expect(html).toMatch(/aria-label="选择 损坏.png" disabled=""/);
    expect(html).toContain("PNG 内容无效");
    expect(html).toContain("其他资源");
  });
});
