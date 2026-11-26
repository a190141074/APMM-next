// 唯一匹配必须保留完整身份，同级歧义不能由低级规则或页面落点掩盖。
import { describe, expect, it } from "vitest";
import {
  matchPlayerResource,
  normalizeName,
  type MatchingRules,
  type MatchResource,
} from "../../../../src-ui/core/domain/resourceMatching";

const rules: MatchingRules = { aliases: {}, overrides: {}, rejected: [] };
const rows: MatchResource[] = [
  {
    key: "profile/one",
    canonical: "UT_Hero_ProfilePhoto_1001",
    section: "profile_photos",
    entityId: "1001",
    variantKey: "base",
    name: "测试头像一",
  },
  {
    key: "monster/one",
    canonical: "UT_Hero_ProfilePhoto_1001",
    section: "monster_profile",
    entityId: "1001",
    variantKey: "base",
    name: "测试头像二",
  },
];

describe("资源分级唯一匹配", () => {
  it("没有配置的普通文件名不会读取规则对象的原型属性", () => {
    for (const canonical of ["__proto__", "constructor", "toString"])
      expect(matchPlayerResource({ canonical }, rows, rules).status).toBe(
        "unmatched",
      );
  });
  it("官方完整名称允许唯一跨区引用，资源分类保持原值", () => {
    const resource = {
      key: "hand/20026",
      canonical: "UT_HandCard_20026",
      section: "hand_card",
    };
    expect(
      matchPlayerResource(
        { canonical: resource.canonical, section: "map_event" },
        [resource],
        rules,
      ),
    ).toEqual({
      status: "matched",
      rule: "canonical",
      candidates: ["hand/20026"],
      key: "hand/20026",
    });
    expect(resource.section).toBe("hand_card");
  });
  it("同名跨区返回歧义，明确分区才能消歧", () => {
    expect(
      matchPlayerResource({ canonical: rows[0].canonical }, rows, rules),
    ).toMatchObject({
      status: "ambiguous",
      rule: "canonical",
      candidates: ["profile/one", "monster/one"],
    });
    expect(
      matchPlayerResource(
        { canonical: rows[0].canonical, section: "monster_profile" },
        rows,
        rules,
      ).key,
    ).toBe("monster/one");
  });
  it("路径、扩展、大小写和分隔符统一后只接受唯一候选", () => {
    expect(normalizeName("F:/mods/UT-Hero-Card-101.PNG.disabled")).toBe(
      "ut_hero_card_101",
    );
    const resource = {
      key: "card/101",
      canonical: "UT_Hero_Card_101",
      section: "card",
    };
    expect(
      matchPlayerResource(
        { canonical: "F:/mods/ut-hero-card-101.PNG" },
        [resource],
        rules,
      ),
    ).toMatchObject({ status: "matched", rule: "normalized", key: "card/101" });
  });
  it("身份规则要求同时显式提供实体、分区和变体", () => {
    const resource = {
      key: "card/skin",
      canonical: "UT_Hero_Card_101_02",
      section: "card",
      entityId: "101",
      variantKey: "02",
    };
    expect(
      matchPlayerResource(
        {
          canonical: "未知文件",
          section: "card",
          entityId: "101",
          variantKey: "02",
        },
        [resource],
        rules,
      ),
    ).toMatchObject({ status: "matched", rule: "identity", key: "card/skin" });
    expect(
      matchPlayerResource({ canonical: "未知文件_101_02" }, [resource], rules)
        .status,
    ).toBe("unmatched");
    expect(
      matchPlayerResource(
        { canonical: "未知文件", section: "card", entityId: "101" },
        [resource],
        rules,
      ).status,
    ).toBe("unmatched");
  });
  it("维护别名和覆盖只引用现有候选，重复别名返回歧义", () => {
    expect(
      matchPlayerResource({ canonical: "头像测试" }, rows, {
        ...rules,
        aliases: { 头像测试: ["monster/one"] },
      }),
    ).toMatchObject({ rule: "maintenance", key: "monster/one" });
    expect(
      matchPlayerResource({ canonical: "头像测试" }, rows, {
        ...rules,
        overrides: { 头像测试: "profile/one" },
      }),
    ).toMatchObject({ rule: "maintenance", key: "profile/one" });
    expect(
      matchPlayerResource({ canonical: "头像测试" }, rows, {
        ...rules,
        aliases: { 头像测试: rows.map((r) => r.key) },
      }).status,
    ).toBe("ambiguous");
    expect(
      matchPlayerResource({ canonical: "头像测试" }, rows, {
        ...rules,
        overrides: { 头像测试: "missing" },
      }).status,
    ).toBe("unmatched");
  });
  it("显式拒绝优先于算法中的精确命中", () => {
    expect(
      matchPlayerResource({ canonical: rows[0].canonical }, rows, {
        ...rules,
        rejected: [rows[0].canonical],
      }),
    ).toEqual({
      status: "rejected",
      rule: "explicit-rejection",
      candidates: [],
    });
  });
  it("名称只接受同级唯一结果，不将短简称或数字猜作身份", () => {
    expect(
      matchPlayerResource({ canonical: "测试头像二" }, rows, rules),
    ).toMatchObject({ status: "matched", rule: "name", key: "monster/one" });
    expect(
      matchPlayerResource({ canonical: "测试头像" }, rows, rules).status,
    ).toBe("ambiguous");
    expect(matchPlayerResource({ canonical: "头像" }, rows, rules).status).toBe(
      "unmatched",
    );
    expect(matchPlayerResource({ canonical: "1001" }, rows, rules).status).toBe(
      "unmatched",
    );
  });
  it("高一级歧义不会被较低级维护规则覆盖", () => {
    expect(
      matchPlayerResource({ canonical: rows[0].canonical }, rows, {
        ...rules,
        overrides: { [rows[0].canonical]: "profile/one" },
      }),
    ).toMatchObject({ status: "ambiguous", rule: "canonical" });
  });
});
