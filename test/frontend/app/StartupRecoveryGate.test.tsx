import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
vi.mock("../../../src-ui/core/services/startupRecovery", () => ({
  startupRecoveryService: {
    status: vi.fn(),
    retry: vi.fn(),
    preflight: vi.fn(),
    reveal: vi.fn(),
  },
}));
import { StartupRecoveryGate } from "../../../src-ui/app/StartupRecoveryGate";
describe("独立启动恢复界面", () => {
  it("状态未确认时不挂载正常工作区", () => {
    const html = renderToStaticMarkup(
      <StartupRecoveryGate>
        <div>BUSINESS_WORKSPACE</div>
      </StartupRecoveryGate>,
    );
    expect(html).not.toContain("BUSINESS_WORKSPACE");
    expect(html).toContain("正在检查启动数据");
  });
  it("冻结时可读错误和预检，不要求Appearance或Workspace Provider", () => {
    const html = renderToStaticMarkup(
      <StartupRecoveryGate
        initialStatus={{
          ready: false,
          dataRoot: "B:/fixture/data",
          issues: ["索引格式来自更高版本"],
          indexState: "blocked",
          checkedAt: 1,
        }}
      >
        <div>BUSINESS_WORKSPACE</div>
      </StartupRecoveryGate>,
    );
    expect(html).not.toContain("BUSINESS_WORKSPACE");
    expect(html).toContain("索引格式来自更高版本");
    expect(html).toContain("重试启动预检");
    expect(html).toContain("打开数据位置");
    expect(html).toContain("只读预检");
    expect(html).not.toContain("立即恢复");
  });
  it("预检完成后挂载现有工作区", () => {
    expect(
      renderToStaticMarkup(
        <StartupRecoveryGate
          initialStatus={{
            ready: true,
            dataRoot: "B:/fixture/data",
            issues: [],
            indexState: "ready",
            checkedAt: 1,
          }}
        >
          <div>BUSINESS_WORKSPACE</div>
        </StartupRecoveryGate>,
      ),
    ).toContain("BUSINESS_WORKSPACE");
  });
});
