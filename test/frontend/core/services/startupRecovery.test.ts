import { describe, expect, it, vi } from "vitest";
const transport = vi.hoisted(() => ({
  invoke: vi.fn(),
  pickDirectory: vi.fn(),
  windowAction: vi.fn(),
}));
vi.mock("../../../../src-ui/core/ipc/transport", () => ({
  native: true,
  ...transport,
}));
import { startupRecoveryService } from "../../../../src-ui/core/services/startupRecovery";

describe("启动恢复专用通道", () => {
  it("状态、重试、预检和定位只调用恢复命令", async () => {
    transport.invoke.mockResolvedValue({ ready: false });
    await startupRecoveryService.status();
    await startupRecoveryService.retry();
    await startupRecoveryService.preflight("B:/isolated/source");
    await startupRecoveryService.reveal("logs");
    expect(transport.invoke.mock.calls).toEqual([
      ["startup_recovery_status"],
      ["startup_recovery_retry"],
      ["startup_recovery_preflight", { source: "B:/isolated/source" }],
      ["startup_recovery_reveal", { category: "logs" }],
    ]);
  });
  it("选来源和退出使用原生壳，无工作区依赖", async () => {
    transport.pickDirectory.mockResolvedValueOnce(["unexpected"]);
    expect(await startupRecoveryService.chooseSource()).toBeNull();
    transport.pickDirectory.mockResolvedValueOnce("B:/isolated/source");
    expect(await startupRecoveryService.chooseSource()).toBe(
      "B:/isolated/source",
    );
    await startupRecoveryService.close();
    expect(transport.windowAction).toHaveBeenCalledWith("close");
  });
});
