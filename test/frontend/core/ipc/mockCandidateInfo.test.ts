import { describe, expect, it } from "vitest";
import type { WorkspaceSnapshot } from "../../../../src-ui/core/ipc/generated/WorkspaceSnapshot";
import { normalizedCandidateInfo } from "../../../../src-ui/core/domain/candidateInfo";
import { mockManagement } from "../../../../src-ui/core/ipc/mockManagement";

describe("浏览器候选信息审查契约", () => {
  it("非冲突字段合并，冲突时不修改夹具的权威记录", () => {
    const base = normalizedCandidateInfo();
    const current = normalizedCandidateInfo();
    current.provenance.artist = "导入画师";
    const draft = normalizedCandidateInfo(); draft.note = "我的备注";
    const file = { hash: "abc", info: current };
    const workspace = { resources: [{ entityId: "cursor", section: "cursor", canonical: "cursor_up", files: [file] }] } as unknown as WorkspaceSnapshot;
    const args = { heroId: "cursor", sectionKey: "cursor", canonical: "cursor_up", hash: "abc" };
    const first = mockManagement("candidate_info_set", { args, base, info: draft }, workspace).value as any;
    expect(first.saved).toBe(true);
    expect(file.info.provenance.artist).toBe("导入画师");
    expect(file.info.note).toBe("我的备注");
    const other = normalizedCandidateInfo(); other.note = "另一个草稿";
    const result = mockManagement("candidate_info_set", { args, base, info: other }, workspace).value as any;
    expect(result.saved).toBe(false);
    expect(result.conflicts).toEqual([{ field: "note", current: ["我的备注"], proposed: ["另一个草稿"] }]);
    expect(file.info.note).toBe("我的备注");
  });
});
