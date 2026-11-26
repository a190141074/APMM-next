// 以 React 元素树验证实际启动入口，原生窗口与 DOM 挂载留给集成验收。
import React from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
const mounted = vi.hoisted(() => ({
  render: vi.fn(),
  release: vi.fn(),
  install: vi.fn(),
}));
vi.mock("react-dom/client", () => ({
  default: { createRoot: () => ({ render: mounted.render }) },
}));
vi.mock("../../src-ui/app/App", () => ({ App: () => null }));
vi.mock("../../src-ui/hooks/useAppearance", () => ({
  AppearanceProvider: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("../../src-ui/core/services/diagnostics", () => ({
  reportFrontendError: vi.fn(),
  installGlobalErrorHandlers: mounted.install,
}));
vi.mock("../../src-ui/core/services/app", () => ({ appService: {} }));
import { FrontendErrorBoundary } from "../../src-ui/app/FrontendErrorBoundary";

describe("应用诊断挂载", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("在启动时包围业务树并在 pagehide 释放全局监听", async () => {
    const target = new EventTarget();
    vi.stubGlobal("window", target);
    vi.stubGlobal("document", { getElementById: () => ({}) });
    mounted.install.mockReturnValue(mounted.release);
    await import("../../src-ui/main");
    const root = mounted.render.mock.calls[0][0] as React.ReactElement<{
      children: React.ReactElement;
    }>;
    expect(root.props.children.type).toBe(FrontendErrorBoundary);
    expect(mounted.install).toHaveBeenCalledWith(target);
    target.dispatchEvent(new Event("pagehide"));
    expect(mounted.release).toHaveBeenCalledTimes(1);
  });
});
