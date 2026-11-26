import { describe, expect, it } from "vitest";
import type { ResourceRecord } from "../../../../src-ui/core/ipc/generated/ResourceRecord";
import {
  filterResourceGroups,
  filterResources,
  groupResources,
} from "../../../../src-ui/core/domain/resources";
import {
  areCurrentResultsSelected,
  resourceSelection,
  toggleCurrentResults,
} from "../../../../src-ui/core/domain/resourceSelection";

const row = (
  entityId: string,
  canonical: string,
  hashes: string[] = [],
  patch: Partial<ResourceRecord> = {},
): ResourceRecord => ({
  key: "card/" + canonical,
  category: "cards",
  entityId,
  entityName: entityId,
  aliases: [],
  nameKnown: true,
  section: "card",
  sectionLabel: "卡面",
  resourceLabel: "卡面",
  variantKey: "base",
  variantLabel: "原皮",
  variantOrder: 0,
  canonical,
  groupKey: entityId,
  fullName: canonical,
  applicationSlot: canonical + ".png",
  originalUrl: null,
  originalStatus: "missing",
  files: hashes.map((hash) => ({
    hash,
    sourceName: hash + ".png",
    path: hash + ".png",
  })),
  activeHash: null,
  disabled: false,
  ...patch,
});
const a = row("1", "a", ["a1", "a2"]);
const b = row("2", "b", ["b1"]);
const c = row("3", "c", ["c1"]);
const d = row("4", "d", ["d1"]);
const group = (key: string, ...resources: ResourceRecord[]) => ({
  key,
  resources,
});
const keys = (values: ReadonlySet<string>) => [...values].sort();

describe("当前筛选结果的成员选择", () => {
  it("两组数量相同但成员完全不同时应补选当前结果，并保留隐藏选择", () => {
    const selected = new Set(["a", "b"]);
    const visible = [group("c", c), group("d", d)];
    expect(areCurrentResultsSelected(visible, selected)).toBe(false);
    const next = toggleCurrentResults(visible, selected);
    expect(keys(next)).toEqual(["a", "b", "c", "d"]);
    expect(keys(selected)).toEqual(["a", "b"]);
    expect(resourceSelection(visible, next, {})).toMatchObject({
      selectedGroupCount: 2,
      hiddenGroupCount: 2,
      allVisibleSelected: true,
    });
    expect(keys(toggleCurrentResults(visible, next))).toEqual(["a", "b"]);
  });

  it("数量相同但只部分相交时只补齐缺少的成员，再次点击只取消可见成员", () => {
    const visible = [group("b", b), group("c", c)];
    const selected = new Set(["a", "b"]);
    expect(resourceSelection(visible, selected, {})).toMatchObject({
      selectedGroupCount: 1,
      hiddenGroupCount: 1,
      allVisibleSelected: false,
    });
    const next = toggleCurrentResults(visible, selected);
    expect(keys(next)).toEqual(["a", "b", "c"]);
    expect(keys(toggleCurrentResults(visible, next))).toEqual(["a"]);
  });

  it("空筛选不是全选，不清空隐藏选择，也不产生任何操作参数", () => {
    const selected = new Set(["a"]);
    expect(areCurrentResultsSelected([], selected)).toBe(false);
    expect(keys(toggleCurrentResults([], selected))).toEqual(["a"]);
    expect(resourceSelection([], selected, {})).toMatchObject({
      visibleGroupCount: 0,
      selectedGroupCount: 0,
      hiddenGroupCount: 1,
      resourceCount: 0,
      fileCount: 0,
      restoreItems: [],
      exportItems: [],
    });
  });

  it("选择资源组、还原资源和导出文件分别计数，隐藏组不进入任务参数", () => {
    const selection = resourceSelection(
      [group("a", a, b), group("c", c)],
      new Set(["a", "hidden"]),
      {},
    );
    expect(selection).toMatchObject({
      visibleGroupCount: 2,
      selectedGroupCount: 1,
      hiddenGroupCount: 1,
      resourceCount: 2,
      fileCount: 3,
    });
    expect(selection.restoreItems).toEqual([
      { entityId: "1", section: "card", canonical: "a", hash: null },
      { entityId: "2", section: "card", canonical: "b", hash: null },
    ]);
    expect(selection.exportItems).toEqual([
      {
        category: "heroes",
        entityId: "1",
        sectionKey: "card",
        canonical: "a",
        hash: "a1",
      },
      {
        category: "heroes",
        entityId: "1",
        sectionKey: "card",
        canonical: "a",
        hash: "a2",
      },
      {
        category: "heroes",
        entityId: "2",
        sectionKey: "card",
        canonical: "b",
        hash: "b1",
      },
    ]);
  });
});

describe("操作资格与待处理资源", () => {
  it.each([null, "target-hash"])(
    "待处理目标 %s 跳过整个配对组，其余组仍可操作",
    (target) => {
      const groups = [group("pair", a, b), group("c", c)];
      const selection = resourceSelection(groups, new Set(["pair", "c"]), {
        [a.key]: target,
      });
      expect(selection.pendingGroupCount).toBe(1);
      expect(selection.resourceCount).toBe(3);
      expect(selection.fileCount).toBe(4);
      expect(selection.restoreItems.map((item) => item.canonical)).toEqual([
        "c",
      ]);
      expect(selection.exportItems.map((item) => item.hash)).toEqual(["c1"]);
      const allPending = resourceSelection(groups, new Set(["pair"]), {
        [a.key]: target,
      });
      expect(allPending.restoreItems).toEqual([]);
      expect(allPending.exportItems).toEqual([]);
    },
  );

  it("隐藏或未选资源的待处理状态不影响当前已选资源", () => {
    const selection = resourceSelection(
      [group("a", a), group("b", b)],
      new Set(["a", "hidden"]),
      { [b.key]: null, [c.key]: "c1" },
    );
    expect(selection.pendingGroupCount).toBe(0);
    expect(selection.restoreItems).toHaveLength(1);
    expect(selection.exportItems.map((item) => item.hash)).toEqual([
      "a1",
      "a2",
    ]);
  });

  it("临时资源不能还原，但未待处理的 Mod 可以导出", () => {
    const temporary = row("5", "temp", ["t1"], { category: "temporary" });
    const groups = [group("temp", temporary), group("a", a)];
    const selection = resourceSelection(groups, new Set(["temp", "a"]), {});
    expect(selection.temporaryResourceCount).toBe(1);
    expect(selection.restoreItems.map((item) => item.canonical)).toEqual(["a"]);
    expect(selection.exportItems.map((item) => item.hash)).toEqual([
      "t1",
      "a1",
      "a2",
    ]);
    const onlyTemporary = resourceSelection(groups, new Set(["temp"]), {});
    expect(onlyTemporary.restoreItems).toEqual([]);
    expect(onlyTemporary.exportItems).toHaveLength(1);
    const pendingTemporary = resourceSelection(groups, new Set(["temp"]), {
      [temporary.key]: null,
    });
    expect(pendingTemporary.restoreItems).toEqual([]);
    expect(pendingTemporary.exportItems).toEqual([]);
  });

  it("没有候选文件时禁止导出，仍可还原非临时资源", () => {
    const empty = row("5", "empty");
    const selection = resourceSelection(
      [group("empty", empty)],
      new Set(["empty"]),
      {},
    );
    expect(selection.fileCount).toBe(0);
    expect(selection.exportItems).toEqual([]);
    expect(selection.restoreItems).toHaveLength(1);
  });
});

describe("复用现有筛选与分组", () => {
  it("列表只提交当前匹配资源；卡片保留完整组与配对数据", () => {
    const rows = [
      row("1", "land", ["land1"], {
        category: "lands",
        groupKey: "pair",
        section: "land",
      }),
      row("1", "platform", [], {
        category: "lands",
        groupKey: "pair",
        section: "platform",
      }),
    ];
    const selected = new Set(["pair"]);
    const listGroups = groupResources(
      filterResources(rows, "lands", "", "no-mod", ""),
      "lands",
    );
    const cardGroups = filterResourceGroups(rows, "lands", "", "no-mod", "");
    const list = resourceSelection(listGroups, selected, {});
    const cards = resourceSelection(cardGroups, selected, {});
    expect(list.selectedGroupCount).toBe(1);
    expect(list.resourceCount).toBe(1);
    expect(list.restoreItems.map((item) => item.canonical)).toEqual([
      "platform",
    ]);
    expect(list.exportItems).toEqual([]);
    expect(cards.resourceCount).toBe(2);
    expect(cards.exportItems.map((item) => item.hash)).toEqual(["land1"]);
  });

  it("跨搜索切换保留选择，再次返回时只有当前成员进入任务", () => {
    const rows = [
      row("11", "alpha_token", ["first"]),
      row("22", "beta_token", ["second"]),
    ];
    const first = filterResourceGroups(
      rows,
      "cards",
      "alpha_token",
      "all",
      "",
      "id",
    );
    const second = filterResourceGroups(
      rows,
      "cards",
      "beta_token",
      "all",
      "",
      "id",
    );
    const selected = toggleCurrentResults(
      second,
      toggleCurrentResults(first, new Set()),
    );
    const scope = resourceSelection(second, selected, {});
    expect(scope).toMatchObject({ selectedGroupCount: 1, hiddenGroupCount: 1 });
    expect(scope.restoreItems.map((item) => item.canonical)).toEqual([
      "beta_token",
    ]);
    expect(scope.exportItems.map((item) => item.hash)).toEqual(["second"]);
    const remaining = toggleCurrentResults(second, selected);
    expect(
      resourceSelection(first, remaining, {}).restoreItems.map(
        (item) => item.canonical,
      ),
    ).toEqual(["alpha_token"]);
  });
});
