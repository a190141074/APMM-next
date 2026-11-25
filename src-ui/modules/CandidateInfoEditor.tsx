// 编辑基线在打开时固定；后端冲突结果需要逐字段明确选择，保存失败保留草稿。
import { useState, useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { CandidateInfo } from "../core/ipc/generated/CandidateInfo";
import type { CandidateInfoField } from "../core/ipc/generated/CandidateInfoField";
import type { CandidateInfoConflict } from "../core/ipc/generated/CandidateInfoConflict";
import { candidateInfoLabels, createCandidateInfoSession } from "../core/domain/candidateInfoEdit";
import { candidateInfoService, type CandidateInfoIdentity } from "../core/services/candidateInfo";
import { CandidateCreditsFields } from "../shared/CandidateCreditsFields";

export function CandidateInfoConflicts({ conflicts, choose }: {
  conflicts: CandidateInfoConflict[];
  choose: (field: CandidateInfoField, side: "current" | "proposed") => void;
}) {
  if (!conflicts.length) return null;
  return <section className="inline-notice" aria-label="信息编辑冲突">
    <h3>信息已在其他位置更新</h3>
    <p>本次保存尚未写入。请选择冲突字段要保留的内容，再保存一次。</p>
    {conflicts.map((entry) => <div key={entry.field}>
      <strong>{candidateInfoLabels[entry.field]}</strong>
      <p>当前内容</p><pre>{entry.current.length ? entry.current.join("\n") : "（空）"}</pre>
      <p>我的草稿</p><pre>{entry.proposed.length ? entry.proposed.join("\n") : "（空）"}</pre>
      <div className="action-row">
        <button className="button" onClick={() => choose(entry.field, "current")}>{"采用当前" + candidateInfoLabels[entry.field]}</button>
        <button className="button" onClick={() => choose(entry.field, "proposed")}>{"采用草稿" + candidateInfoLabels[entry.field]}</button>
      </div>
    </div>)}
  </section>;
}

export function CandidateInfoEditor({ initial, args, disabled, onOpen, onBusyChange }: {
  initial: CandidateInfo;
  args: CandidateInfoIdentity;
  disabled: boolean;
  onOpen: (url: string) => void;
  onBusyChange: (busy: boolean) => void;
}) {
  const client = useQueryClient();
  const [session] = useState(() => createCandidateInfoSession(initial, async (base, draft) => {
    onBusyChange(true);
    try {
      const result = await candidateInfoService.save(args, base, draft);
      if (result.saved) void client.invalidateQueries({ queryKey: ["workspace"] });
      return result;
    } finally { onBusyChange(false); }
  }));
  const state = useSyncExternalStore(session.subscribe, session.read, session.read);
  return <>
    <CandidateCreditsFields info={state.draft} onChange={session.setDraft} disabled={disabled || state.busy || state.conflicts.length > 0} onOpen={onOpen} />
    <CandidateInfoConflicts conflicts={state.conflicts} choose={session.choose} />
    <div className="action-row"><button className="button" disabled={disabled || state.busy || state.conflicts.length > 0} onClick={() => void session.save()}>保存信息</button></div>
    {(state.error || state.saved) && <p role="status">{state.error || "信息已保存"}</p>}
  </>;
}
