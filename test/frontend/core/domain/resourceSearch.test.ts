import { describe, expect, it } from "vitest";
import catalog from "../../../../config/resources.json";
import type { ResourceRecord } from "../../../../src-ui/core/ipc/generated/ResourceRecord";
import type { WorkspaceSnapshot } from "../../../../src-ui/core/ipc/generated/WorkspaceSnapshot";
import {
  acceptWorkspaceSnapshot,
  mergeWorkspaceDelta,
} from "../../../../src-ui/core/domain/workspace";
import {
  editDistance,
  filterResources,
  rankSearch,
  searchScore,
} from "../../../../src-ui/core/domain/resources";
import { ResourceSearchCache } from "../../../../src-ui/core/domain/resourceSearchCache";

const base = catalog.find(
  (row) => row.category === "heroes",
)! as ResourceRecord;
const row = (
  key: string,
  patch: Partial<ResourceRecord> = {},
): ResourceRecord => ({
  ...base,
  key,
  entityId: key,
  canonical: "stable_" + key,
  fullName: "stable_" + key,
  category: "heroes",
  section: "card",
  entityName: "帕露南",
  aliases: ["Parunan", "老板娘"],
  files: [],
  activeHash: null,
  disabled: false,
  ...patch,
});
const keys = (
  rows: ResourceRecord[],
  query: string,
  mode: "smart" | "id" = "smart",
) => rankSearch(rows, query, mode).map(({ row }) => row.key);
const file = (sourceName: string, hash = "0123456789abcdef") =>
  ({ sourceName, hash }) as ResourceRecord["files"][number];
const snapshot = (resources: ResourceRecord[], revision = 1) =>
  ({ resources, revision }) as WorkspaceSnapshot;

describe("搜索派生数据与版本边界", () => {
  it("规范化大小写和空白后保留评分、完整身份排序及空查询输入顺序", () => {
    const rows = [row("z"), row("a"), row("direct", { entityName: "Parunam" })];
    expect(
      rankSearch(rows, "Parunam").map(({ row, score }) => [row.key, score]),
    ).toEqual([
      ["direct", 0],
      ["a", 1],
      ["z", 1],
    ]);
    expect(keys(rows, "  PARUNAM\t ")).toEqual(keys(rows, "Parunam"));
    expect(keys(rows, "   ")).toEqual(["z", "a", "direct"]);
  });
  it("缓存键区分模式、分类、部位和资源状态", () => {
    const rows = [
      row("applied", {
        files: [file("summer.png")],
        activeHash: "0123456789abcdef",
      }),
      row("disabled", {
        files: [file("summer.png")],
        activeHash: "0123456789abcdef",
        disabled: true,
      }),
      row("other-part", { section: "model" }),
      row("other-route", { category: "cards" }),
    ];
    const filter = (
      route: "heroes" | "cards",
      state: "all" | "applied" | "has-mod" | "no-mod",
      part = "",
      mode: "smart" | "id" = "smart",
    ) =>
      filterResources(rows, route, "Parunan", state, part, mode).map(
        (r) => r.key,
      );
    expect(keys(rows, "Parunan")).toHaveLength(4);
    expect(keys(rows, "Parunan", "id")).toEqual([]);
    expect(filter("heroes", "all")).toEqual([
      "applied",
      "disabled",
      "other-part",
    ]);
    expect(filter("cards", "all")).toEqual(["other-route"]);
    expect(filter("heroes", "applied")).toEqual(["applied"]);
    expect(filter("heroes", "has-mod")).toEqual(["applied", "disabled"]);
    expect(filter("heroes", "no-mod")).toEqual(["other-part"]);
    expect(filter("heroes", "all", "model")).toEqual(["other-part"]);
    expect(filter("heroes", "all", "", "id")).toEqual([]);
    expect(filter("heroes", "applied")).toEqual(["applied"]);
  });
  it("增量更新后添加、删除、改名、hash 与状态均不沿用旧查询结果", () => {
    const unchanged = row("keep");
    const before = snapshot([
      unchanged,
      row("rename", { files: [file("old-title.png")] }),
      row("remove"),
    ]);
    expect(keys(before.resources, "new-title", "id")).toEqual([]);
    expect(keys(before.resources, "old-title", "id")).toEqual(["rename"]);
    expect(keys(before.resources, "remove", "id")).toEqual(["remove"]);
    expect(
      filterResources(before.resources, "heroes", "", "applied", ""),
    ).toEqual([]);
    const updated = row("rename", {
      aliases: ["全新昵称"],
      files: [file("new-title.png", "fedcba9876543210")],
      activeHash: "fedcba9876543210",
    });
    const result = mergeWorkspaceDelta(before, {
      baseRevision: 1,
      revision: 2,
      resources: [updated, row("added")],
      removedKeys: ["remove"],
      fullRefresh: false,
    });
    const after = result.snapshot!;
    expect(result.refresh).toBe(false);
    expect(after.resources.find((r) => r.key === "keep")).toBe(unchanged);
    expect(keys(after.resources, "new-title", "id")).toEqual(["rename"]);
    expect(keys(after.resources, "old-title", "id")).toEqual([]);
    expect(keys(after.resources, "fedcba9876543210", "id")).toEqual(["rename"]);
    expect(keys(after.resources, "remove", "id")).toEqual([]);
    expect(keys(after.resources, "added", "id")).toEqual(["added"]);
    expect(keys(after.resources, "全新昵称")).toEqual(["rename"]);
    expect(
      filterResources(after.resources, "heroes", "", "applied", ""),
    ).toEqual([updated]);
    expect(keys(before.resources, "old-title", "id")).toEqual(["rename"]);
  });
  it("完整快照的映射与别名变化也发布新版本，无关版本保留资源共享", () => {
    const before = snapshot([row("one", { aliases: ["旧别称"] })]);
    expect(keys(before.resources, "旧别称")).toEqual(["one"]);
    const after = acceptWorkspaceSnapshot(
      before,
      snapshot(
        [row("one", { aliases: ["全新名号"], entityName: "新角色" })],
        2,
      ),
    );
    expect(keys(after.resources, "全新名号")).toEqual(["one"]);
    expect(keys(after.resources, "旧别称")).toEqual([]);
    expect(
      acceptWorkspaceSnapshot(after, { ...after, revision: 3 }).resources,
    ).toBe(after.resources);
  });
  it("查询内共享名称距离不替代每个资源的身份直接匹配", () => {
    const rows = [row("stable_Parunam"), row("other")];
    expect(
      rankSearch(rows, "Parunam").map(({ row, score }) => [row.key, score]),
    ).toEqual([
      ["stable_Parunam", 0],
      ["other", 1],
    ]);
    expect(searchScore(row("path"), "stable_patx")).toBeNull();
    expect(searchScore(row("numeric"), "102")).toBeNull();
  });
  it("返回数组与评分包装可独立修改，缓存不会被调用方污染", () => {
    const rows = [row("b"), row("a")];
    const first = rankSearch(rows, "Parunan");
    first.reverse();
    first[0].score = 99;
    first.pop();
    expect(
      rankSearch(rows, "Parunan").map(({ row, score }) => [row.key, score]),
    ).toEqual([
      ["a", 0],
      ["b", 0],
    ]);
    expect(rankSearch(rows, "Parunan")[0].row).toBe(rows[1]);
  });
  it("Unicode、单字与超长身份查询保留既有边界", () => {
    const rows = [
      row("unicode", { entityName: "星𠮷🌙", aliases: ["帕露南"] }),
    ];
    expect(editDistance("𠮷🌙", "𠮷⭐")).toBe(1);
    expect(editDistance("", "𠮷🌙")).toBe(2);
    expect(keys(rows, "𠮷🌙")).toEqual(["unicode"]);
    expect(keys(rows, "帕")).toEqual(["unicode"]);
    expect(keys(rows, "怕")).toEqual([]);
    expect(keys(rows, "x".repeat(300), "id")).toEqual([]);
  });
});

describe("有界查询缓存", () => {
  const result = (count: number) =>
    Array.from({ length: count }, (_, index) => ({ index, score: 0 }));
  it("同时按最近使用顺序和结果总量淘汰，替换不会重复计数", () => {
    const cache = new ResourceSearchCache(2, 3);
    cache.set("a", result(1));
    cache.set("b", result(1));
    cache.get("a");
    cache.set("c", result(2));
    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("a")).toHaveLength(1);
    expect(cache.size).toBe(2);
    expect(cache.resultCount).toBe(3);
    cache.set("a", result(2));
    expect(cache.get("c")).toBeUndefined();
    expect(cache.resultCount).toBe(2);
    cache.set("oversize", result(4));
    expect(cache.get("oversize")).toBeUndefined();
    expect(cache.resultCount).toBe(2);
  });
  it("空结果仍受条目上限约束，大结果绕过缓存仍可正常返回", () => {
    const cache = new ResourceSearchCache();
    for (let i = 0; i < 100; i++) cache.set(String(i), []);
    expect(cache.size).toBe(64);
    expect(cache.resultCount).toBe(0);
    expect(cache.get("0")).toBeUndefined();
    expect(cache.get("99")).toEqual([]);
    const rows = Array.from({ length: 16_385 }, (_, i) => row(String(i)));
    expect(rankSearch(rows, "")).toHaveLength(rows.length);
    expect(rankSearch(rows, "")).toHaveLength(rows.length);
  });
});
