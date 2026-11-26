// 编辑基线在打开时固定；后端冲突结果需要逐字段明确选择，保存失败保留草稿。
import { useState, useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { CandidateInfo } from "../core/ipc/generated/CandidateInfo";
import type { CandidateInfoField } from "../core/ipc/generated/CandidateInfoField";
import type { CandidateInfoConflict } from "../core/ipc/generated/CandidateInfoConflict";
import { candidateInfoLabels, createCandidateInfoSession } from "../core/domain/candidateInfoEdit";
import { candidateInfoService, type CandidateInfoIdentity } from "../core/services/candidateInfo";
import { CandidatePublicationEditor } from "./CandidatePublicationEditor";
import { PublicationDetails } from "../shared/PublicationDetails";
import type { PublicationInfo } from "../core/ipc/generated/PublicationInfo";
import { CandidateCreditsFields } from "../shared/CandidateCreditsFields";

function ConflictValue({ field, values }: { field: CandidateInfoField; values: string[] }) {
  if (field === "publication") {
    const [info, partId] = JSON.parse(values[0] || '[null,""]') as [PublicationInfo | null, string];
    return info ? <PublicationDetails info={info} partId={partId} /> : <p>（没有作品资料）</p>;
  }
  return <pre>{values.length ? values.join("\n") : "（空）"}</pre>;
}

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
      <p>当前内容</p><ConflictValue field={entry.field} values={entry.current} />
      <p>我的草稿</p><ConflictValue field={entry.field} values={entry.proposed} />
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
  const [imageBusy, setImageBusy] = useState(false);
  const [session] = useState(() => createCandidateInfoSession(initial, async (base, draft) => {
    onBusyChange(true);
    try {
      const result = await candidateInfoService.save(args, base, draft);
      if (result.saved) void client.invalidateQueries({ queryKey: ["workspace"] });
      return result;
    } finally { onBusyChange(false); }
  }));
  const state = useSyncExternalStore(session.subscribe, session.read, session.read);
  const locked = disabled || state.busy || imageBusy || state.conflicts.length > 0;
  return <>
    <CandidateCreditsFields info={state.draft} onChange={session.setDraft} disabled={locked} onOpen={onOpen} />
    <CandidatePublicationEditor info={state.draft} onChange={session.setDraft} disabled={locked} onBusyChange={(busy) => { setImageBusy(busy); onBusyChange(busy); }} />
    <CandidateInfoConflicts conflicts={state.conflicts} choose={session.choose} />
    <div className="action-row"><button className="button" disabled={locked} onClick={() => void session.save()}>保存信息</button></div>
    {(state.error || state.saved) && <p role="status">{state.error || "信息已保存"}</p>}
  </>;
}
