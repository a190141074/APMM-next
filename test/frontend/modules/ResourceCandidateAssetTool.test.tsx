// 补齐图片仅作用于当前资源，压缩预览不能阻止获取无损原图。修改日期：2026-11-26。
import {
  Children,
  isValidElement,
  type ReactNode,
  type ReactElement,
} from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
vi.mock("../../../src-ui/shared/Ui", () => ({
  AssetImage: () => null,
  Badge: ({ children }: { children: ReactNode }) => children,
}));
import type { ResourceRecord } from "../../../src-ui/core/ipc/generated/ResourceRecord";
import type { useResourceActions } from "../../../src-ui/hooks/useResourceActions";
import { ResourceCandidateRow } from "../../../src-ui/modules/ResourceCandidateRow";

function button(
  node: ReactNode,
  text: string,
): ReactElement<{ onClick: () => void }> | undefined {
  if (!isValidElement(node)) return;
  if (node.type === "button" && renderToStaticMarkup(node).includes(text))
    return node as ReactElement<{ onClick: () => void }>;
  for (const child of Children.toArray(
    (node.props as { children?: ReactNode }).children,
  )) {
    const result = button(child, text);
    if (result) return result;
  }
}

function row(originalStatus: string): ResourceRecord {
  return {
    key: "hand_card/UT_HandCard_10007",
    canonical: "UT_HandCard_10007",
    category: "cards",
    section: "hand_card",
    entityId: "10007",
    entityName: "测试卡牌",
    fullName: "UT_HandCard_10007",
    sectionLabel: "手牌",
    resourceLabel: "手牌",
    groupKey: "card:10007",
    nameKnown: true,
    aliases: [],
    variantKey: "default",
    variantLabel: "默认",
    variantOrder: 0,
    applicationSlot: "UT_HandCard_10007",
    originalUrl: originalStatus === "cache" ? "preview.webp" : null,
    originalStatus,
    files: [],
    activeHash: null,
    disabled: false,
  };
}

describe("资源行资产工具联动", () => {
  it("详情紧凑模式保留所有候选与部位名，列表仍限制三张预览", () => {
    const record = row("ready");
    record.files = Array.from({ length: 5 }, (_, i) => ({ hash: `hash-${i}`, sourceName: `候选${i}`, path: `/fixture/${i}.png` }));
    const actions = { pendingTargets: {} } as unknown as ReturnType<typeof useResourceActions>;
    const detail = renderToStaticMarkup(ResourceCandidateRow({ row: record, actions, compact: true, candidateLimit: null, showEntityName: false }));
    expect(detail).toContain("compact-part");
    expect(detail).toContain("<h3>手牌</h3>");
    expect(detail.match(/class="candidate-apply"/g)).toHaveLength(5);
    const list = renderToStaticMarkup(ResourceCandidateRow({ row: record, actions, compact: true }));
    expect(list.match(/class="candidate-apply"/g)).toHaveLength(3);
  });
  it.each([
    ["missing", "补齐本地原图"],
    ["cache", "提取无损原图"],
  ])("%s 精确提取当前 canonical", (status, label) => {
    const task = vi.fn(async () => "task-id");
    const actions = {
      api: { task },
      act: (action: () => unknown) => action(),
      pendingTargets: {},
    } as unknown as ReturnType<typeof useResourceActions>;
    const tree = ResourceCandidateRow({ row: row(status), actions });
    const action = button(tree, label);
    expect(action).toBeDefined();
    action!.props.onClick();
    expect(task).toHaveBeenCalledWith("aux-run", "补齐本地原图", {
      command: "extract",
      name: "UT_HandCard_10007",
    });
    const markup = renderToStaticMarkup(tree);
    expect(markup).toContain("candidate-resource-actions");
    expect(markup).toContain(">资产</span>");
    expect(markup).not.toContain(">在资产工具中查看</button>");
  });
  it("资产和 outimg 定位保留为独立按钮，定位仍使用原始可信路径", () => {
    const command = vi.fn();
    const record = {
      ...row("ready"),
      outimgPath: "B:/fixture/outimg/UT_HandCard_10007.png",
    };
    const actions = {
      api: { command },
      act: (action: () => unknown) => action(),
      pendingTargets: {},
    } as unknown as ReturnType<typeof useResourceActions>;
    const tree = ResourceCandidateRow({ row: record, actions });
    expect(renderToStaticMarkup(tree)).toContain("candidate-resource-actions");
    const locate = button(tree, "定位");
    expect(locate).toBeDefined();
    locate!.props.onClick();
    expect(command).toHaveBeenCalledWith("outimg_reveal", {
      path: record.outimgPath,
    });
  });
  it("原版与候选区之间使用独立的装饰分隔线", () => {
    const actions = { pendingTargets: {} } as unknown as ReturnType<
      typeof useResourceActions
    >;
    const markup = renderToStaticMarkup(
      ResourceCandidateRow({ row: row("cache"), actions }),
    );
    expect(markup).toContain('class="candidate-divider" aria-hidden="true"');
    expect(markup.indexOf("candidate-divider")).toBeGreaterThan(
      markup.indexOf("放大原版"),
    );
    expect(markup.indexOf("candidate-divider")).toBeLessThan(
      markup.indexOf("candidate-add"),
    );
  });
  it("添加候选按钮直接启动当前部位的导入", () => {
    const record = row("ready");
    const addCandidate = vi.fn();
    const setImporting = vi.fn();
    const actions = {
      pendingTargets: {},
      addCandidate,
      setImporting,
    } as unknown as ReturnType<typeof useResourceActions>;
    const tree = ResourceCandidateRow({ row: record, actions });
    const add = button(tree, "添加候选");

    add!.props.onClick();

    expect(addCandidate).toHaveBeenCalledWith(record);
    expect(setImporting).not.toHaveBeenCalled();
  });
});
