import { describe, expect, it, vi } from "vitest";
import { normalizedCandidateInfo } from "../../../../src-ui/core/domain/candidateInfo";
const transport = vi.hoisted(() => ({ command: vi.fn() }));
vi.mock("../../../../src-ui/core/services/app", () => ({ appService: transport }));
import { candidateInfoService } from "../../../../src-ui/core/services/candidateInfo";

describe("候选信息保存契约", () => {
  it("向后端同时传递固定候选身份、打开基线和草稿，并返回冲突结果", async () => {
    const base = normalizedCandidateInfo();
    const draft = normalizedCandidateInfo();
    draft.note = "待保存";
    const args = { heroId: "cursor", sectionKey: "cursor", canonical: "cursor_up", hash: "abc" };
    const result = { saved: false, info: base, proposed: draft, conflicts: [{ field: "note", current: ["其他备注"], proposed: ["待保存"] }] };
    transport.command.mockResolvedValue(result);
    expect(await candidateInfoService.save(args, base, draft)).toEqual(result);
    expect(transport.command).toHaveBeenCalledWith("candidate_info_set", { args, base, info: draft });
  });
});
