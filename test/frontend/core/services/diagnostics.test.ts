import { beforeEach, describe, expect, it, vi } from "vitest";
const backend = vi.hoisted(() => ({
  native: true,
  command: vi.fn(),
  window: vi.fn(),
}));
vi.mock("../../../../src-ui/core/services/app", () => ({ appService: backend }));
import { installGlobalErrorHandlers, reportFrontendError } from "../../../../src-ui/core/services/diagnostics";

describe("统一前端诊断入口", () => {
  beforeEach(() => {
    backend.command.mockReset();
    backend.command.mockResolvedValue(undefined);
  });

  it("上报所有字段前脱敏，IPC 拒绝不会产生新拒绝或重复报告", async () => {
    backend.command.mockRejectedValue(new Error("logger unavailable"));
    expect(() =>
      reportFrontendError(
        "import token=context-secret",
        new Error("password=message-secret"),
        "Authorization: Bearer detail-secret",
      ),
    ).not.toThrow();
    await new Promise((resolve) => setImmediate(resolve));
    expect(backend.command).toHaveBeenCalledTimes(1);
    const payload = JSON.stringify(backend.command.mock.calls[0]);
    for (const secret of ["context-secret", "message-secret", "detail-secret"])
      expect(payload).not.toContain(secret);
    expect(payload).toContain("log_client_error");
  });

  it("同步 IPC 异常也不会逃出上报入口", () => {
    backend.command.mockImplementation(() => {
      throw new Error("sync failure");
    });
    expect(() => reportFrontendError("render", "failed")).not.toThrow();
  });

  it("全局监听记录 error/rejection 并能够完整释放", async () => {
    const target = new EventTarget();
    const off = installGlobalErrorHandlers(target as Window);
    const error = Object.assign(new Event("error"), {
      error: new Error("render failed"),
      message: "render failed",
      filename: "app.js",
      lineno: 3,
      colno: 4,
    });
    const rejection = Object.assign(new Event("unhandledrejection"), {
      reason: { token: "never-log" },
    });
    target.dispatchEvent(error);
    target.dispatchEvent(rejection);
    await Promise.resolve();
    expect(backend.command).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(backend.command.mock.calls)).not.toContain(
      "never-log",
    );
    off();
    off();
    target.dispatchEvent(error);
    target.dispatchEvent(rejection);
    expect(backend.command).toHaveBeenCalledTimes(2);
  });
});
