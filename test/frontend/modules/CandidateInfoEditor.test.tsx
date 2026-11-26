import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterAll, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  // 预览 IPC 模块在导入时读取浏览器存储并检测宿主环境。
  vi.stubGlobal("window", {});
  vi.stubGlobal("localStorage", { getItem: () => null, setItem: vi.fn() });
});
afterAll(() => vi.unstubAllGlobals());

vi.mock("../../../src-ui/core/services/candidateInfo", () => ({ candidateInfoService: { save: vi.fn() } }));
import { CandidateInfoConflicts } from "../../../src-ui/modules/CandidateInfoEditor";

describe("候选信息冲突选择", () => {
  it("显示双方值并要求逐字段明确选边", () => {
    const choices: unknown[] = [];
    const tree = <CandidateInfoConflicts conflicts={[
      { field: "note", current: ["其他窗口备注"], proposed: ["我的备注"] },
      { field: "authorUrls", current: ["https://example.test/remote"], proposed: [] },
    ]} choose={(field, side) => choices.push([field, side])} />;
    const markup = renderToStaticMarkup(tree);
    expect(markup).toContain("其他窗口备注");
    expect(markup).toContain("我的备注");
    expect(markup).toContain("采用当前备注");
    expect(markup).toContain("采用草稿备注");
    expect(markup).toContain("（空）");
    const rendered = CandidateInfoConflicts(tree.props);
    function visit(node: React.ReactNode) {
      if (!React.isValidElement<any>(node)) return;
      if (node.type === "button" && node.props.children === "采用当前备注") node.props.onClick();
      React.Children.forEach(node.props.children, visit);
    }
    visit(rendered);
    expect(choices).toEqual([["note", "current"]]);
  });
});
