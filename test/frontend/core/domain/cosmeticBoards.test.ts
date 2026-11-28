// 装扮分区必须覆盖新增资源，并保持原始资源身份及快捷顺序。
import { describe, expect, it } from "vitest";
import type { ResourceRecord } from "../../../../src-ui/core/ipc/generated/ResourceRecord";
import {
  boardForResource,
  cosmeticBoards,
  isCosmeticCategory,
  moveCosmeticShortcut,
  normalizeCosmeticShortcuts,
  readCosmeticShortcuts,
  resourcesForBoard,
} from "../../../../src-ui/core/domain/cosmeticBoards";

function row(category: string, section = category): ResourceRecord {
  return {
    key: `${category}/${section}/1`,
    category,
    entityId: "1",
    entityName: "测试资源",
    nameKnown: true,
    aliases: [],
    section,
    sectionLabel: section,
    resourceLabel: section,
    variantKey: "default",
    variantLabel: "默认",
    variantOrder: 0,
    canonical: `UT_${section}_1`,
    groupKey: "1",
    fullName: `UT_${section}_1`,
    applicationSlot: `UT_${section}_1`,
    originalUrl: null,
    originalStatus: "not-extracted",
    files: [{ hash: "a", sourceName: "测试.png", path: "vault/a.png" }],
    activeHash: "a",
    disabled: false,
  };
}

describe("装扮大类与真实资源边界", () => {
  it.each([
    ["lands", "land", "lands"],
    ["lands", "platform", "lands"],
    ["dice", "dice", "dice"],
    ["items", "item_misc_icon", "items"],
    ["chips", "relic", "chips"],
    ["cursors", "cursor", "cursors"],
    ["maps", "map", "maps"],
    ["cosmetics", "account_headshot", "portraits"],
    ["cosmetics", "account_headshot_icon", "portraits"],
    ["cosmetics", "account_background", "profile-backgrounds"],
    ["cosmetics", "fashion_background_icon", "profile-backgrounds"],
    ["cosmetics", "card_back", "card-appearance"],
    ["cosmetics", "card_front", "card-appearance"],
    ["cosmetics", "main_background_icon", "lobby-effects"],
    ["cosmetics", "kill_effect_icon", "lobby-effects"],
    ["cosmetics", "gacha_theme", "gacha-themes"],
    ["cosmetics", "banner", "activities-store"],
    ["cosmetics", "product_recommendation", "activities-store"],
    ["cosmetics", "activity", "activities-store"],
    ["cosmetics", "store", "activities-store"],
    ["cosmetics", "future_unknown", "other-cosmetics"],
  ])("%s/%s 定位到唯一大类 %s", (category, section, key) => {
    const resource = row(category, section);
    expect(boardForResource(resource)?.key).toBe(key);
    const containing = cosmeticBoards.filter(
      (board) => resourcesForBoard([resource], board.key).length,
    );
    expect(containing.map((board) => board.key)).toEqual([key]);
  });

  it("角色物品图标、卡面与怪物保持原入口", () => {
    for (const resource of [
      row("heroes", "item_icons"),
      row("cards", "hand_card"),
      row("monsters", "monster_card"),
      row("temporary"),
    ]) {
      expect(boardForResource(resource)).toBeUndefined();
      expect(isCosmeticCategory(resource.category)).toBe(false);
    }
    expect(isCosmeticCategory("cosmetics")).toBe(true);
    expect(isCosmeticCategory("lands")).toBe(true);
  });

  it("板块筛选保留地块完整配对和资源对象身份", () => {
    const land = row("lands", "land");
    const platform = row("lands", "platform");
    const rows = [land, platform, row("cosmetics", "card_back")];
    const result = resourcesForBoard(rows, "lands");
    expect(result).toEqual([land, platform]);
    expect(result[0]).toBe(land);
    expect(result[1]).toBe(platform);
    expect(result[0].category).toBe("lands");
    expect(result[0].files[0].path).toBe("vault/a.png");
    expect(rows).toHaveLength(3);
  });
});

describe("装扮快捷方式偏好", () => {
  it("过滤未知值及重复项并保留用户顺序", () => {
    expect(
      normalizeCosmeticShortcuts(["dice", "lands", "dice", "unknown", 1, null]),
    ).toEqual(["dice", "lands"]);
    expect(normalizeCosmeticShortcuts({ lands: true })).toEqual([]);
  });

  it("损坏或非数组的旧偏好安全回退", () => {
    expect(readCosmeticShortcuts("[broken")).toEqual([]);
    expect(readCosmeticShortcuts('{"lands":true}')).toEqual([]);
    expect(readCosmeticShortcuts(null)).toEqual([]);
    expect(readCosmeticShortcuts('["cursors","chips","cursors"]')).toEqual([
      "cursors",
      "chips",
    ]);
  });

  it("新增快捷项插入指定位置，默认添加到末尾", () => {
    const current = ["lands", "chips"] as const;
    expect(moveCosmeticShortcut(current, "dice", "chips")).toEqual([
      "lands",
      "dice",
      "chips",
    ]);
    expect(moveCosmeticShortcut(current, "dice")).toEqual([
      "lands",
      "chips",
      "dice",
    ]);
    expect(current).toEqual(["lands", "chips"]);
  });

  it("移动现有快捷项只保留一次，移动到自身前方保持顺序", () => {
    const current = ["lands", "dice", "chips"] as const;
    expect(moveCosmeticShortcut(current, "chips", "lands")).toEqual([
      "chips",
      "lands",
      "dice",
    ]);
    expect(moveCosmeticShortcut(current, "lands")).toEqual([
      "dice",
      "chips",
      "lands",
    ]);
    expect(moveCosmeticShortcut(current, "dice", "dice")).toEqual([
      "lands",
      "dice",
      "chips",
    ]);
  });
});
