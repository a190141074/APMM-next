// 补齐图片仅作用于当前资源，压缩预览不能阻止获取无损原图。修改日期：2026-11-26。
import { Children, isValidElement, type ReactNode, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
vi.mock("../../../src-ui/shared/Ui", () => ({
  AssetImage: () => null,
  Badge: ({ children }: { children: ReactNode }) => children,
}));
import type { ResourceRecord } from "../../../src-ui/core/ipc/generated/ResourceRecord";
import type { useResourceActions } from "../../../src-ui/hooks/useResourceActions";
import { ResourceCandidateRow } from "../../../src-ui/modules/ResourceCandidateRow";

function button(node: ReactNode, text: string): ReactElement<{ onClick: () => void }> | undefined {
  if (!isValidElement(node)) return;
  if (node.type === "button" && renderToStaticMarkup(node).includes(text))
    return node as ReactElement<{ onClick: () => void }>;
  for (const child of Children.toArray((node.props as { children?: ReactNode }).children)) {
    const result = button(child, text);
    if (result) return result;
  }
}

function row(originalStatus: string): ResourceRecord {
  return {
    key: "hand_card/UT_HandCard_10007", canonical: "UT_HandCard_10007",
    category: "cards", section: "hand_card", entityId: "10007", entityName: "测试卡牌",
    fullName: "UT_HandCard_10007", sectionLabel: "手牌", resourceLabel: "手牌", groupKey: "card:10007",
    nameKnown: true, aliases: [], variantKey: "default", variantLabel: "默认", variantOrder: 0,
    applicationSlot: "UT_HandCard_10007", originalUrl: originalStatus === "cache" ? "preview.webp" : null,
    originalStatus, files: [], activeHash: null, disabled: false,
  };
}

describe("资源行资产工具联动", () => {
  it.each([["missing", "补齐本地原图"], ["cache", "提取无损原图"]])("%s 精确提取当前 canonical", (status, label) => {
    const task = vi.fn(async () => "task-id");
    const actions = { api: { task }, act: (action: () => unknown) => action(), pendingTargets: {} } as unknown as ReturnType<typeof useResourceActions>;
    const tree = ResourceCandidateRow({ row: row(status), actions });
    const action = button(tree, label);
    expect(action).toBeDefined();
    action!.props.onClick();
    expect(task).toHaveBeenCalledWith("aux-run", "补齐本地原图", {
      command: "extract", name: "UT_HandCard_10007",
    });
    expect(renderToStaticMarkup(tree)).toContain("在资产工具中查看");
  });
});
