// 修改日期：2026-11-28。紧凑排列只改变展示层级，保留资源记录和实体隔离。
import { describe, expect, it } from "vitest";
import type { ResourceRecord } from "../../../../src-ui/core/ipc/generated/ResourceRecord";
import { resourceListEntries } from "../../../../src-ui/core/domain/resources";
import * as presentation from "../../../../src-ui/core/domain/resourcePresentation";

function row(
  entityId: string,
  section: string,
  variantOrder = 0,
  category = "heroes",
): ResourceRecord {
  const canonical = `${category}_${entityId}_${section}_${variantOrder}`;
  return {
    key: canonical,
    category,
    entityId,
    entityName: `对象${entityId}`,
    nameKnown: true,
    aliases: [],
    section,
    sectionLabel: section,
    resourceLabel: section,
    variantKey: `skin${variantOrder}`,
    variantLabel: variantOrder ? "契约皮" : "原皮",
    variantOrder,
    canonical,
    groupKey: entityId,
    fullName: canonical,
    applicationSlot: canonical,
    originalUrl: null,
    originalStatus: "missing",
    files: [],
    activeHash: null,
    disabled: false,
  };
}
const heroes = [
  row("101", "card"),
  row("102", "body"),
  row("101", "body", 1),
  row("101", "body"),
  row("101", "card", 1),
];
const headings = (entries: ReturnType<typeof resourceListEntries>) =>
  entries
    .filter((entry) => entry.kind === "heading")
    .map((entry) => entry.label);

describe("角色紧凑排列", () => {
  it("默认角色、皮肤、部位，同皮肤的部位连续且保留原始资源身份", () => {
    const entries = resourceListEntries(heroes);
    expect(headings(entries)).toEqual([
      "对象101",
      "原皮",
      "契约皮",
      "对象102",
      "原皮",
    ]);
    const leaves = entries.filter((entry) => entry.kind === "resource");
    expect(leaves.map((entry) => entry.row.key)).toEqual([
      heroes[3].key,
      heroes[0].key,
      heroes[2].key,
      heroes[4].key,
      heroes[1].key,
    ]);
    for (const entry of leaves) expect(heroes).toContain(entry.row);
  });
  it("可改为角色、部位、皮肤，集合和记录不改变", () => {
    const entries = resourceListEntries(heroes, new Set(), "part");
    expect(headings(entries)).toEqual([
      "对象101",
      "card",
      "body",
      "对象102",
      "body",
    ]);
    expect(
      new Set(
        entries
          .filter((entry) => entry.kind === "resource")
          .map((entry) => entry.row),
      ),
    ).toEqual(new Set(heroes));
  });
  it("皮肤折叠按角色隔离，两种排列也使用不同的折叠身份", () => {
    const entries = resourceListEntries(heroes);
    const skins = entries.filter(
      (entry) => entry.kind === "heading" && entry.label === "原皮",
    );
    expect(skins).toHaveLength(2);
    expect(skins[0].key).not.toBe(skins[1].key);
    const collapsed = new Set([skins[0].key]);
    expect(
      resourceListEntries(heroes, collapsed)
        .filter((entry) => entry.kind === "resource")
        .map((entry) => entry.row.key),
    ).toEqual([heroes[2].key, heroes[4].key, heroes[1].key]);
    expect(
      resourceListEntries(heroes, collapsed, "part").filter(
        (entry) => entry.kind === "resource",
      ),
    ).toHaveLength(5);
  });
  it("怪物固定实体、部位，不插入皮肤层", () => {
    const monsters = [
      row("1", "body", 0, "monsters"),
      row("2", "card", 0, "monsters"),
    ];
    for (const order of ["skin", "part"] as const)
      expect(headings(resourceListEntries(monsters, new Set(), order))).toEqual(
        ["对象1", "body", "对象2", "card"],
      );
  });
  it("紧凑顺序按板块读取，缺省和失效值使用皮肤优先", () => {
    const storage = (values: Record<string, string>) => ({
      getItem: (key: string) => values[key] ?? null,
    });
    expect(presentation.readResourceListOrder(storage({}), "heroes")).toBe(
      "skin",
    );
    expect(
      presentation.readResourceListOrder(
        storage({ "apmm.resource-list-order.heroes": "part" }),
        "heroes",
      ),
    ).toBe("part");
    expect(
      presentation.readResourceListOrder(
        storage({ "apmm.resource-list-order.heroes": "obsolete" }),
        "heroes",
      ),
    ).toBe("skin");
  });
});
