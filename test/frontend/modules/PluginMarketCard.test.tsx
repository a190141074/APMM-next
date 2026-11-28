// 插件详情保留可选长文入口，打开和关闭不能触发安装操作。修改日期：2026-11-28。
import { isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ open: false }));
vi.mock("../../../src-ui/hooks/useApp", () => ({ useImage: vi.fn() }));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: () => [
    state.open,
    (open: boolean) => {
      state.open = open;
    },
  ],
}));
vi.mock("../../../src-ui/shared/Ui", async (original) => ({
  ...(await original<typeof import("../../../src-ui/shared/Ui")>()),
  Modal: ({
    open,
    title,
    children,
    onClose,
  }: {
    open: boolean;
    title: string;
    children: ReactNode;
    onClose: () => void;
  }) =>
    open ? (
      <section aria-label={title}>
        {children}
        <button onClick={onClose}>关闭</button>
      </section>
    ) : null,
}));

import { PluginMarketCard } from "../../../src-ui/modules/plugin-market/PluginMarketCard";

function find(
  node: ReactNode,
  predicate: (props: Record<string, unknown>) => boolean,
): Record<string, any> | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const result = find(child, predicate);
      if (result) return result;
    }
  } else if (isValidElement<Record<string, any>>(node)) {
    if (predicate(node.props)) return node.props;
    return find(node.props.children, predicate);
  }
}

function card(details?: string) {
  return PluginMarketCard({
    title: "示例插件",
    icon: null,
    category: "本地插件",
    status: "已安装",
    description: "简短说明",
    details,
    version: "1.0.0",
    availableVersion: "1.1.0",
    meta: "独立作者",
    actions: <button onClick={install}>下载安装</button>,
  });
}
const install = vi.fn();

describe("插件卡片详情契约", () => {
  beforeEach(() => {
    state.open = false;
    install.mockClear();
  });

  it("常驻详情入口打开补充介绍，关闭后不改安装动作", () => {
    const content = "补充第一段。\n补充第二段。";
    const initial = card(content);
    expect(renderToStaticMarkup(initial)).not.toContain(content);
    const trigger = find(
      initial,
      (props) => props["aria-label"] === "示例插件详情",
    );
    expect(trigger).toBeDefined();
    trigger!.onClick();
    const opened = card(content);
    const html = renderToStaticMarkup(opened);
    expect(html).toContain(content);
    expect(html).toContain("补充介绍");
    const dialog = find(opened, (props) => props.title === "示例插件详情");
    expect(dialog).toBeDefined();
    dialog!.onClose();
    expect(renderToStaticMarkup(card(content))).not.toContain(content);
    expect(install).not.toHaveBeenCalled();
    find(card(content), (props) => props.onClick === install)!.onClick();
    expect(install).toHaveBeenCalledOnce();
  });

  it.each([undefined, "", "   "])(
    "未提供补充介绍 %j 时仍能打开明确空态",
    (details) => {
      const initial = card(details);
      const trigger = find(
        initial,
        (props) => props["aria-label"] === "示例插件详情",
      );
      expect(trigger).toBeDefined();
      trigger!.onClick();
      const html = renderToStaticMarkup(card(details));
      expect(html).toContain("暂无补充介绍");
      expect(html).toContain("简短说明");
      expect(install).not.toHaveBeenCalled();
    },
  );

  it("补充内容作为纯文本呈现，不执行作者 HTML", () => {
    state.open = true;
    const html = renderToStaticMarkup(card("<script>bad()</script>"));
    expect(html).toContain("&lt;script&gt;bad()&lt;/script&gt;");
    expect(html).not.toContain("<script>");
  });
});
