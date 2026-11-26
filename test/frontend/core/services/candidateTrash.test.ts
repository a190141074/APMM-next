import { describe, expect, it, vi } from "vitest";
import { candidateTrashService } from "../../../../src-ui/core/services/candidateTrash";
const api = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock("../../../../src-ui/core/services/app", () => ({ call: api.call }));
describe("候选回收服务", () => {
  it("恢复只发送持久记录编号，不接受目标路径", async () => {
    api.call.mockResolvedValue(undefined);
    await candidateTrashService.restore("record-1");
    expect(api.call).toHaveBeenLastCalledWith("candidate_trash_restore", {
      id: "record-1",
    });
  });
});
