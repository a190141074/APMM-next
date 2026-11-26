// 编辑会话只保存打开基线与草稿；最终合并和提交始终由后端库锁保护。
import type { CandidateInfo } from "../ipc/generated/CandidateInfo";
import type { CandidateInfoField } from "../ipc/generated/CandidateInfoField";
import type { CandidateInfoConflict } from "../ipc/generated/CandidateInfoConflict";
import type { CandidateInfoSaveResult } from "../ipc/generated/CandidateInfoSaveResult";
import { normalizedCandidateInfo } from "./candidateInfo";
import { errorText } from "./resources";

export const candidateInfoLabels: Record<CandidateInfoField, string> = {
  author: "作者", authorUrls: "作者链接", artist: "画师", artistUrls: "画师链接",
  sourceUrl: "来源链接", version: "版本", note: "备注", publication: "作品资料与子包归属",
};

function copy(value: CandidateInfo): CandidateInfo {
  const info = normalizedCandidateInfo(value);
  return structuredClone(info);
}

export type CandidateInfoEditState = {
  base: CandidateInfo;
  draft: CandidateInfo;
  conflicts: CandidateInfoConflict[];
  busy: boolean;
  error: string;
  saved: boolean;
};

/** 选边只修改对应元数据字段，不能触及候选哈希、路径或归属。 */
function chosen(info: CandidateInfo, field: CandidateInfoField, values: string[]): CandidateInfo {
  const result = copy(info);
  if (field === "note") result.note = values[0] || "";
  else if (field === "publication") {
    const [publication, partId] = JSON.parse(values[0] || '[null,""]');
    result.provenance.publication = publication;
    result.provenance.partId = partId;
  }
  else if (field === "authorUrls" || field === "artistUrls") result.provenance[field] = [...values];
  else result.provenance[field] = values[0] || "";
  return result;
}

/** 阻止双提交；冲突时保留草稿，明确选边后使用返回的当前值再次比较。 */
export function createCandidateInfoSession(initial: CandidateInfo,
  save: (base: CandidateInfo, draft: CandidateInfo) => Promise<CandidateInfoSaveResult>) {
  let state: CandidateInfoEditState = { base: copy(initial), draft: copy(initial), conflicts: [], busy: false, error: "", saved: false };
  const listeners = new Set<() => void>();
  const update = (patch: Partial<CandidateInfoEditState>) => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };
  return {
    read: () => state,
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    setDraft(draft: CandidateInfo) {
      if (state.busy || state.conflicts.length) return;
      update({ draft: copy(draft), error: "", saved: false });
    },
    choose(field: CandidateInfoField, side: "current" | "proposed") {
      if (state.busy) return;
      const conflict = state.conflicts.find((entry) => entry.field === field);
      if (!conflict) return;
      update({ draft: chosen(state.draft, field, conflict[side]),
        conflicts: state.conflicts.filter((entry) => entry.field !== field), saved: false });
    },
    async save(): Promise<boolean> {
      if (state.busy || state.conflicts.length) return false;
      update({ busy: true, error: "", saved: false });
      try {
        const result = await save(copy(state.base), copy(state.draft));
        update({ base: copy(result.info), draft: copy(result.saved ? result.info : result.proposed),
          conflicts: result.conflicts, saved: result.saved });
        return result.saved;
      } catch (error) {
        update({ error: errorText(error) });
        return false;
      } finally { update({ busy: false }); }
    },
  };
}
