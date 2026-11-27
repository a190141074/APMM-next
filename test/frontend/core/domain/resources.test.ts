// 混合部位、禁用候选和配对资源的回归用例，验证筛选不改变实体身份。
import { describe, expect, it } from "vitest";
import type { ResourceRecord } from "../../../../src-ui/core/ipc/generated/ResourceRecord";
import {
  filterResourceGroups,
  filterResources,
  resourceGroupSummary,
  resourceListEntries,
} from "../../../../src-ui/core/domain/resources";
const row = (
  key: string,
  entityId: string,
  patch: Partial<ResourceRecord> = {},
): ResourceRecord =>
  ({
    key,
    category: "heroes",
    entityId,
    entityName: `角色${entityId}`,
    canonical: key,
    fullName: key,
    aliases: [],
    section: "body",
    sectionLabel: "身体",
    files: [],
    activeHash: null,
    disabled: false,
    ...patch,
  }) as ResourceRecord;
const file = { hash: "a", sourceName: "候选.png", path: "a.png" };
const mixed = [
  row("cover", "101", { section: "card" }),
  row("body", "101", { files: [file], activeHash: "a" }),
  row("empty", "102"),
  row("disabled", "103", { files: [file], activeHash: "a", disabled: true }),
];
describe("资源页状态与实体边界", () => {
  it("无 Mod 只显示完全没有候选的角色", () => {
    expect(
      filterResourceGroups(mixed, "heroes", "", "no-mod", "").map((g) => g.key),
    ).toEqual(["102"]);
    expect(
      filterResourceGroups(mixed, "heroes", "", "has-mod", "").map(
        (g) => g.key,
      ),
    ).toEqual(["101", "103"]);
  });
  it("已应用排除保留 activeHash 的禁用资源，禁用候选仍属于有 Mod", () => {
    expect(
      filterResources(mixed, "heroes", "", "applied", "").map((r) => r.key),
    ).toEqual(["body"]);
    expect(
      filterResourceGroups(mixed, "heroes", "", "applied", "").map(
        (g) => g.key,
      ),
    ).toEqual(["101"]);
  });
  it("搜索和部位筛选保留整名角色的封面及统计", () => {
    const group = filterResourceGroups(
      mixed,
      "heroes",
      "body",
      "has-mod",
      "body",
      "id",
    )[0];
    expect(group.resources.map((r) => r.key)).toEqual(["cover", "body"]);
    expect(resourceGroupSummary(group)).toEqual({
      cover: mixed[0],
      mods: 1,
      applied: 1,
    });
    expect(mixed[0].files).toHaveLength(0);
  });
  it("角色整体状态与详情逐部位筛选可以得出空详情", () => {
    const group = filterResourceGroups(
      mixed,
      "heroes",
      "",
      "applied",
      "card",
    )[0];
    expect(group.key).toBe("101");
    expect(
      filterResources(group.resources, "heroes", "", "applied", "card"),
    ).toEqual([]);
    expect(
      filterResources(group.resources, "heroes", "", "all", ""),
    ).toHaveLength(2);
  });
  it("地块配对保持完整身份和统计，详情仍逐资源筛选", () => {
    const lands = [
      row("land", "1", {
        category: "lands",
        groupKey: "land:1",
        files: [file],
      }),
      row("platform", "1", { category: "lands", groupKey: "land:1" }),
    ];
    const group = filterResourceGroups(lands, "lands", "", "no-mod", "")[0];
    expect(group.resources).toEqual(lands);
    expect(resourceGroupSummary(group).mods).toBe(1);
    expect(
      filterResources(group.resources, "lands", "", "no-mod", "").map(
        (r) => r.key,
      ),
    ).toEqual(["platform"]);
  });
  it("智能搜索继续按匹配优先级排序实体", () => {
    const rows = [
      row("a", "101", { entityName: "Parunan" }),
      row("b", "102", { entityName: "Parunanx" }),
    ];
    expect(
      filterResourceGroups(rows, "heroes", "Parunanx", "all", "").map(
        (g) => g.key,
      ),
    ).toEqual(["102", "101"]);
  });
});

describe("部位列表的实体层级", () => {
  const monster = (
    key: string,
    entityId: string,
    section: string,
    variantOrder = 0,
  ) =>
    row(key, entityId, {
      category: "monsters",
      section,
      sectionLabel: section,
      variantKey: `skin-${variantOrder}`,
      variantLabel: `皮肤${variantOrder}`,
      variantOrder,
    });
  const rows = [
    monster("a-base", "1", "card"),
    monster("b-body", "2", "body"),
    monster("a-skin", "1", "card", 1),
    monster("a-body", "1", "body"),
  ];
  it("先归属实体，再在实体内按部位与皮肤排列，绝不跨怪物汇总部位", () => {
    const entries = resourceListEntries(rows);
    expect(
      entries
        .filter((entry) => entry.kind === "heading")
        .map((entry) => [entry.label, entry.depth, entry.count]),
    ).toEqual([
      ["角色1", 0, 3],
      ["card", 1, 2],
      ["body", 1, 1],
      ["角色2", 0, 1],
      ["body", 1, 1],
    ]);
    expect(
      entries
        .filter((entry) => entry.kind === "resource")
        .map((entry) => entry.row.key),
    ).toEqual(["a-base", "a-skin", "a-body", "b-body"]);
    expect(entries.find((entry) => entry.kind === "resource")?.row).toBe(
      rows[0],
    );
  });
  it("同名部位折叠只影响当前实体，折叠父级也不隐藏其他实体", () => {
    const entries = resourceListEntries(rows);
    const bodyHeadings = entries.filter(
      (entry) => entry.kind === "heading" && entry.label === "body",
    );
    expect(new Set(bodyHeadings.map((entry) => entry.key)).size).toBe(2);
    const collapsed = resourceListEntries(rows, new Set([bodyHeadings[0].key]));
    expect(
      collapsed
        .filter((entry) => entry.kind === "resource")
        .map((entry) => entry.row.key),
    ).toEqual(["a-base", "a-skin", "b-body"]);
    const entity = entries.find(
      (entry) => entry.kind === "heading" && entry.depth === 0,
    )!;
    expect(
      resourceListEntries(rows, new Set([entity.key]))
        .filter((entry) => entry.kind === "resource")
        .map((entry) => entry.row.key),
    ).toEqual(["b-body"]);
  });
  it("卡面仍直接按部位分组，过滤后不补入隐藏资源", () => {
    const cards = [
      row("hand", "1", { category: "cards", section: "hand" }),
      row("event", "2", { category: "cards", section: "event" }),
    ];
    const entries = resourceListEntries(cards);
    expect(entries.filter((entry) => entry.kind === "heading")).toHaveLength(2);
    expect(
      resourceListEntries(rows.filter((record) => record.key === "a-skin"))
        .filter((entry) => entry.kind === "resource")
        .map((entry) => entry.row.key),
    ).toEqual(["a-skin"]);
  });
  it("平铺卡面的同部位候选保留智能搜索相关度顺序", () => {
    const cards = [
      row("UT_HandCard_10001", "10001", {
        category: "cards",
        section: "hand",
        entityName: "Parunan",
        variantOrder: 0,
      }),
      row("UT_HandCard_10002", "10002", {
        category: "cards",
        section: "hand",
        entityName: "Parunanx",
        variantOrder: 0,
      }),
    ];
    const ranked = filterResources(cards, "cards", "Parunanx", "all", "");
    expect(ranked.map((record) => record.key)).toEqual([
      "UT_HandCard_10002",
      "UT_HandCard_10001",
    ]);
    expect(
      resourceListEntries(ranked)
        .filter((entry) => entry.kind === "resource")
        .map((entry) => entry.row.key),
    ).toEqual(ranked.map((record) => record.key));
  });
});
