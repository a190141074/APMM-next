// Modified by OpenAI - 2026-12-10
import { describe, expect, it } from "vitest";
import {
  dropSummary,
  planDrop,
  rowTarget,
} from "../../../../src-ui/core/domain/dropImport";
import type { ResourceRecord } from "../../../../src-ui/core/ipc/generated/ResourceRecord";
const rule = {
  category: "cursors",
  heroId: "cursor",
  sectionKey: "cursor",
  canonical: "cursor_up",
};
const landing = {
  heroId: "cursor",
  sectionKey: "cursor",
  canonical: "cursor_down",
};
const resource = (canonical: string, entityName: string): ResourceRecord => ({
  key: `cursor/${canonical}`,
  category: "cursors",
  entityId: "cursor",
  entityName,
  nameKnown: true,
  aliases: [],
  section: "cursor",
  sectionLabel: "鼠标",
  resourceLabel: "鼠标",
  variantKey: "base",
  variantLabel: "原版",
  variantOrder: 0,
  canonical,
  groupKey: "cursor",
  fullName: canonical,
  applicationSlot: canonical,
  originalUrl: null,
  originalStatus: "not-extracted",
  files: [],
  activeHash: null,
  disabled: false,
});
describe("拖入分流", () => {
  it("明确归属携带用户选择时的目录修订", () => {
    expect(rowTarget(resource("cursor_up", "鼠标抬起"), "catalog-b")).toEqual({
      heroId: "cursor",
      sectionKey: "cursor",
      canonical: "cursor_up",
      catalogRevision: "catalog-b",
    });
  });
  it("未知 PNG 在完整目录唯一标准化匹配", () => {
    const plan = planDrop(
      ["CURSOR-UP.png"],
      [{ path: "CURSOR-UP.png", target: null }],
      undefined,
      [resource("cursor_up", "鼠标抬起")],
    );
    expect(plan.targets["CURSOR-UP.png"].canonical).toBe("cursor_up");
    expect(plan.diagnostics).toMatchObject([
      { path: "CURSOR-UP.png", status: "matched", rule: "normalized" },
    ]);
  });
  it("后端精确结果不受目录智能歧义或维护拒绝影响", () => {
    const plan = planDrop(
      ["cursor_up.png"],
      [{ path: "cursor_up.png", target: rule }],
      undefined,
      [resource("cursor_up", "鼠标抬起")],
      { aliases: {}, overrides: {}, rejected: ["cursor_up"] },
    );
    expect(plan.targets["cursor_up.png"].canonical).toBe("cursor_up");
    expect(plan.diagnostics).toEqual([]);
  });
  it("智能歧义没有落点时等待玩家选择", () => {
    const plan = planDrop(
      ["共同名称.png"],
      [{ path: "共同名称.png", target: null }],
      undefined,
      [resource("cursor_up", "共同名称"), resource("cursor_down", "共同名称")],
    );
    expect(plan.targets["共同名称.png"]).toBeUndefined();
    expect(plan.unknown).toEqual(["共同名称.png"]);
    expect(plan.diagnostics).toMatchObject([
      {
        status: "ambiguous",
        rule: "name",
        assignedBy: "selection",
        candidates: ["cursor/cursor_up", "cursor/cursor_down"],
      },
    ]);
  });
  it("智能歧义没有明确落点时只进入归属选择", () => {
    const plan = planDrop(
      ["共同名称.png"],
      [{ path: "共同名称.png", target: null }],
      undefined,
      [resource("cursor_up", "共同名称"), resource("cursor_down", "共同名称")],
    );
    expect(plan.unknown).toEqual(["共同名称.png"]);
    expect(plan.known).toEqual([]);
    expect(plan.diagnostics).toMatchObject([
      { status: "ambiguous", assignedBy: "selection" },
    ]);
  });
  it("维护拒绝和未匹配的图片在没有明确落点时等待选择", () => {
    const plan = planDrop(
      ["别名测试.png", "未知.png"],
      [
        { path: "别名测试.png", target: null },
        { path: "未知.png", target: null },
      ],
      undefined,
      [resource("cursor_up", "别名测试")],
      { aliases: {}, overrides: {}, rejected: ["别名测试"] },
    );
    expect(plan.unknown).toEqual(["别名测试.png", "未知.png"]);
    expect(plan.targets["未知.png"]).toBeUndefined();
    expect(plan.diagnostics).toMatchObject([
      { status: "rejected" },
      { status: "unmatched", assignedBy: "selection" },
    ]);
  });
  it("智能名称使用展示名称但不修改资源与保存字段", () => {
    const row = resource("cursor_up", "鼠标抬起");
    const original = JSON.stringify(row);
    const plan = planDrop(
      ["鼠标抬起.png"],
      [{ path: "鼠标抬起.png", target: null }],
      undefined,
      [row],
    );
    expect(plan.targets["鼠标抬起.png"].canonical).toBe("cursor_up");
    expect(JSON.stringify(row)).toBe(original);
  });
  it("明确落点覆盖文件名和智能匹配，并且整批落到同一部位", () => {
    const plan = planDrop(
      ["cursor_up.png", "unknown.png"],
      [
        { path: "cursor_up.png", target: rule },
        { path: "unknown.png", target: null },
      ],
      landing,
      new Proxy([] as ResourceRecord[], {
        get() {
          throw new Error("明确落点不应访问资源目录");
        },
      }),
      { aliases: {}, overrides: {}, rejected: ["unknown"] },
    );
    expect(plan.targets["cursor_up.png"].canonical).toBe("cursor_down");
    expect(plan.targets["unknown.png"].canonical).toBe("cursor_down");
    expect(plan.unknown).toEqual([]);
    expect(plan.diagnostics).toEqual([]);
  });
  it("只有未知 PNG 需要选择，包分卷去重且 JPG 明确不支持", () => {
    const plan = planDrop(
      [
        "cursor_up.PNG",
        "unknown.png",
        "one.part001.apmod",
        "one.part002.apmod",
        "cursor_up.jpg",
      ],
      [{ path: "cursor_up.PNG", target: rule }],
    );
    expect(plan.known).toEqual(["cursor_up.PNG"]);
    expect(plan.unknown).toEqual(["unknown.png"]);
    expect(plan.packages).toEqual(["one.part001.apmod"]);
    expect(plan.unsupported).toEqual(["cursor_up.jpg"]);
  });
  it("Windows 大小写与分隔符不同的同一文件只提交一次", () => {
    expect(
      planDrop(["B:/one.PNG", "b:\\one.png"], [], landing).known,
    ).toHaveLength(1);
  });
  it("入库成功与应用失败分别计数", () => {
    expect(
      dropSummary([
        { file: "a", ok: true, duplicate: false, applied: true },
        {
          file: "b",
          ok: true,
          duplicate: false,
          applied: false,
          applyError: "未配置",
        },
        { file: "c", ok: true, duplicate: true, applied: false },
        {
          file: "d",
          ok: false,
          duplicate: false,
          applied: false,
          reason: "坏图",
        },
      ]),
    ).toBe("新入库 2 · 重复 1 · 导入失败 1 · 已应用 1 · 应用失败 1");
  });
});
