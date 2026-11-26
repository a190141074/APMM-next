// 资产入口必须跨页面保留定位，并按 APMM 的显示分类返回资源页。修改日期：2026-11-26。
import { describe, expect, it } from "vitest";
import type { ResourceRecord } from "../../../../src-ui/core/ipc/generated/ResourceRecord";
import {
  assetResourceDestination,
  parseAssetWorkbenchRequest,
} from "../../../../src-ui/core/domain/assetWorkbenchNavigation";

describe("资产工作台导航", () => {
  it("保留跨页面定位所需的精确资源身份", () => {
    expect(parseAssetWorkbenchRequest({
      resourceKey: "card/UT_Hero_Card_101",
      category: "heroes", entityId: "101", section: "card",
    })).toEqual({
      resourceKey: "card/UT_Hero_Card_101",
      category: "heroes", entityId: "101", section: "card",
    });
    expect(parseAssetWorkbenchRequest(null)).toBeNull();
    expect(parseAssetWorkbenchRequest({ entityId: 101 })).toBeNull();
    expect(parseAssetWorkbenchRequest({ resourceKey: "x".repeat(513) })).toBeNull();
    expect(parseAssetWorkbenchRequest({ arbitrary: "unknown" })).toBeNull();
  });

  it("角色部位显示在怪物时使用显示分类返回，不重建槽位", () => {
    const row = { key: "card2/UT_Hero_Card2_1061", category: "monsters",
      section: "card2" } as ResourceRecord;
    expect(assetResourceDestination([row], row.key)).toEqual({
      route: "monsters", searchKey: "monsters", focusKey: row.key,
    });
  });

  it("装扮返回对应板块并让旧搜索不遮挡目标", () => {
    const row = { key: "card_back/UT_CardBack_1", category: "cosmetics",
      section: "card_back" } as ResourceRecord;
    expect(assetResourceDestination([row], row.key)).toEqual({
      route: "cosmetics", board: "card-appearance",
      searchKey: "cosmetics:card-appearance", focusKey: row.key,
    });
    expect(assetResourceDestination([row], "missing")).toBeNull();
  });
});
