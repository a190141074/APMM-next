import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
const backend = vi.hoisted(() => ({
  command: vi.fn().mockResolvedValue(undefined),
  window: vi.fn().mockResolvedValue(undefined),
  cancel: vi.fn(),
}));
vi.mock("../../../src-ui/core/services/app", () => ({ appService: backend }));
vi.mock("../../../src-ui/core/services/diagnostics", () => ({
  reportFrontendError: vi.fn(),
}));
import { reportFrontendError } from "../../../src-ui/core/services/diagnostics";
import { FrontendErrorBoundary } from "../../../src-ui/app/FrontendErrorBoundary";

function elements(node: React.ReactNode): React.ReactElement<any>[] {
  if (!React.isValidElement(node)) return [];
  return [
    node,
    ...React.Children.toArray((node.props as any).children).flatMap(elements),
  ];
}

describe("局部界面错误边界", () => {
  it("正常渲染保留子界面", () => {
    expect(
      renderToStaticMarkup(
        <FrontendErrorBoundary>
          <div>业务界面</div>
        </FrontendErrorBoundary>,
      ),
    ).toContain("业务界面");
  });

  it("错误后显示恢复动作，上报组件堆栈，重试不取消后端任务", async () => {
    const boundary = new FrontendErrorBoundary({
      children: <div>业务界面</div>,
      context: "page",
    });
    boundary.state = FrontendErrorBoundary.getDerivedStateFromError(
      new Error("token=secret"),
    );
    boundary.componentDidCatch(new Error("token=secret"), {
      componentStack: "at Page",
    });
    expect(reportFrontendError).toHaveBeenCalledWith(
      "page",
      expect.any(Error),
      "at Page",
    );
    const tree = boundary.render();
    const markup = renderToStaticMarkup(tree);
    expect(markup).toContain("打开诊断日志");
    expect(markup).toContain("后台任务");
    expect(markup).not.toContain("token=secret");
    const buttons = elements(tree).filter((node) => node.type === "button");
    await buttons
      .find((node) => node.props.children === "打开诊断日志")!
      .props.onClick();
    await buttons
      .find((node) => node.props.children === "退出应用")!
      .props.onClick();
    boundary.setState = ((patch: object) => {
      boundary.state = { ...boundary.state, ...patch };
    }) as typeof boundary.setState;
    buttons.find((node) => node.props.children === "重试界面")!.props.onClick();
    expect(renderToStaticMarkup(boundary.render())).toContain("业务界面");
    expect(backend.command).toHaveBeenCalledWith("logs_reveal");
    expect(backend.window).toHaveBeenCalledWith("close");
    expect(backend.cancel).not.toHaveBeenCalled();
  });
});
