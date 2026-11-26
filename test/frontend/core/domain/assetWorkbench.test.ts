import { describe, expect, it } from "vitest";
import {
  assetQuery,
  savedAssetScope,
  savedCombinedAssetScope,
  toggleAssetSelection,
  addAssetSelection,
  assetPreviewScale,
  assetNavigationQuery,
  assetStatusLabel,
  assetTaskErrors,
  assetDefaultCategory,
} from "../../../../src-ui/core/domain/assetWorkbench";

describe("图片资产工作台的范围与选择", () => {
  it("范围保留分类、对象和部位，保存时去掉分页位置", () => {
    expect(
      savedAssetScope(
        "角色立绘",
        {
          category: "heroes",
          sections: ["card", "card"],
          entityIds: ["101"],
          search: "  sfw  ",
          offset: 200,
          limit: 80,
        },
        "scope-1",
      ),
    ).toEqual({
      id: "scope-1",
      name: "角色立绘",
      query: {
        category: "heroes",
        sections: ["card"],
        entityIds: ["101"],
        search: "sfw",
      },
    });
  });
  it("切换筛选不会改变已有选择，追加范围按源身份去重", () => {
    const selected = toggleAssetSelection(["hero-a"], "card-b");
    expect(addAssetSelection(selected, ["ui-c", "card-b"])).toEqual([
      "hero-a",
      "card-b",
      "ui-c",
    ]);
    expect(toggleAssetSelection(selected, "hero-a")).toEqual(["card-b"]);
  });
  it("浏览查询限制分页大小，空筛选不制造固定资源名单", () => {
    expect(
      assetQuery({
        category: "",
        sections: [],
        entityIds: [],
        offset: -3,
        limit: 5000,
      }),
    ).toEqual({ offset: 0, limit: 200 });
    expect(assetQuery({ search: " 新卡面 ", limit: 72 })).toEqual({
      search: "新卡面",
      offset: 0,
      limit: 72,
    });
  });
  it("资源页预填保留对象和部位，单个资源仍可准确定位", () => {
    expect(
      assetNavigationQuery({
        category: "heroes",
        entityId: "101",
        section: "card",
      }),
    ).toEqual({ category: "heroes", entityIds: ["101"], sections: ["card"] });
    expect(
      assetNavigationQuery({ resourceKey: "card/UT_Hero_Card_101" }),
    ).toEqual({ search: "UT_Hero_Card_101" });
  });
  it("适应窗口不放大低分辨率原图，100% 模式保持真实像素", () => {
    expect(assetPreviewScale(100, 100, 500, 500, "fit")).toBe(1);
    expect(assetPreviewScale(1000, 500, 500, 500, "fit")).toBe(0.5);
    expect(assetPreviewScale(1000, 500, 200, 200, 1)).toBe(1);
    expect(assetStatusLabel("unsupported")).toBe("暂不支持");
  });
  it("组合方案保存动态条件与明确单张身份，不固定已解析的范围成员", () => {
    const scope = savedCombinedAssetScope(
      "常用素材",
      [
        { category: "heroes", sections: ["card"] },
        { category: "cards" },
        { ids: ["one-ui-image"] },
      ],
      "scheme",
    );
    expect(scope.queries).toEqual([
      { category: "heroes", sections: ["card"] },
      { category: "cards" },
      { ids: ["one-ui-image"] },
    ]);
  });
  it("保留批量任务中的单项错误身份，便于精确重试", () => {
    expect(
      assetTaskErrors({
        categories: [
          {
            errors: [
              { id: "image-1", name: "new_texture", message: "依赖缺失" },
            ],
          },
        ],
      }),
    ).toEqual([{ id: "image-1", name: "new_texture", message: "依赖缺失" }]);
    expect(assetTaskErrors(null)).toEqual([]);
  });
  it("旧版默认范围只迁移导航分类，不扩大为自动提取", () => {
    expect(assetDefaultCategory("hero")).toBe("heroes");
    expect(assetDefaultCategory("relic")).toBe("chips");
    expect(assetDefaultCategory("all")).toBe("");
    expect(assetDefaultCategory("unknown-old-value")).toBe("");
  });
});
