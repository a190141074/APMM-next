// 候选处理只修改本次审查决定；已有候选保持只读，应用仍交由既有导入提交协议。
import { useRef, useState } from "react";
import {
  importCandidateStatus,
  importSelectionDecision,
  runImportConflictReview,
  idleImportConflict,
  type ImportCandidateGroup,
  type ImportConflictProgress,
  type ImportConflictRow,
} from "../core/domain/importConflicts";
import "../import-conflicts.css";

type Props = {
  group: ImportCandidateGroup;
  rows: ImportConflictRow[];
  selected: ReadonlySet<string>;
  disabled?: boolean;
  onSelect: (next: Set<string>) => void;
  onReview?: (next: Set<string>) => Promise<void>;
  onLocate: (id: string) => void;
  onPendingChange?: (pending: boolean) => void;
};

export function ImportConflictDetails({
  group,
  rows,
  selected,
  disabled = false,
  onSelect,
  onReview,
  onLocate,
  onPendingChange,
}: Props) {
  const [states, setStates] = useState<Record<string, ImportConflictProgress>>(
    {},
  );
  const inFlight = useRef(false);
  const progress = states[group.key] || idleImportConflict;
  const pending = progress.phase === "pending";
  const locked = disabled || pending;
  const resource = group.resource;
  async function review(next: Set<string>) {
    if (inFlight.current || locked) return;
    inFlight.current = true;
    onPendingChange?.(true);
    const key = group.key;
    try {
      await runImportConflictReview(next, onSelect, onReview, (value) =>
        setStates((old) => ({ ...old, [key]: value })),
      );
    } finally {
      inFlight.current = false;
      onPendingChange?.(false);
    }
  }
  function decide(id: string, action: "remove" | "choose") {
    try {
      void review(importSelectionDecision(rows, selected, id, action));
    } catch (error) {
      setStates((old) => ({
        ...old,
        [group.key]: {
          phase: "failed",
          message: error instanceof Error ? error.message : String(error),
        },
      }));
    }
  }
  return (
    <section
      className="import-conflict-details"
      aria-label="导入候选与问题明细"
      aria-busy={pending}
    >
      <h3>
        {resource?.entityName || group.entityId || "待确认归属"} ·{" "}
        {resource?.resourceLabel || group.canonical || "未知资源"}
      </h3>
      <dl className="import-conflict-identity">
        <dt>资源身份</dt>
        <dd>
          {group.entityId || "未知实体"} / {group.section || "未知部位"} /{" "}
          {group.canonical || "未识别"}
        </dd>
        {resource && (
          <>
            <dt>资源库键</dt>
            <dd>{resource.key}</dd>
            <dt>应用槽位</dt>
            <dd>{resource.applicationSlot || "无有效应用槽位"}</dd>
          </>
        )}
      </dl>
      <p>
        同槽不同内容可作为独立候选入库。“本次仅采用此项”仅保留本槽本次待导入的一项；最终应用遵循导入入口规则与提交时的选择。
      </p>
      <div className="import-conflict-columns">
        <div>
          <h4>已有候选</h4>
          {!resource ? (
            <p>尚未匹配资源库条目，请核对归属并重新预检。</p>
          ) : !resource.files.length ? (
            <p>当前资源库暂无候选。</p>
          ) : (
            <ul>
              {resource.files.map((file) => (
                <li key={file.hash + file.path}>
                  <strong>{file.sourceName}</strong>
                  <span>
                    {!resource.disabled && resource.activeHash === file.hash
                      ? "当前应用"
                      : "已入库候选"}
                  </span>
                  <code>{file.hash}</code>
                  <small>{file.path}</small>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div>
          <h4>准备导入的候选</h4>
          <ul>
            {group.rows.map((row) => (
              <li key={row.id} data-import-detail-id={row.id}>
                <strong>
                  {row.meta?.sourceName || row.sourceName || row.path || row.id}
                </strong>
                <span>
                  {importCandidateStatus(row)} ·{" "}
                  {row.phase === "completed"
                    ? "决定已锁定"
                    : selected.has(row.id)
                      ? "本次已选"
                      : "本次未选"}
                </span>
                <small>条目：{row.id}</small>
                <code>{row.hash || row.meta?.hash || "无可用摘要"}</code>
                {row.path && <small>{row.path}</small>}
                {row.error && <p className="danger">预检：{row.error}</p>}
                {row.result?.reason && (
                  <p className="danger">上次处理：{row.result.reason}</p>
                )}
                {row.result?.applyError && (
                  <p className="danger">
                    已入库、未应用：{row.result.applyError}
                  </p>
                )}
                <div className="import-conflict-actions">
                  <button
                    type="button"
                    className="button"
                    disabled={locked}
                    onClick={() => onLocate(row.id)}
                  >
                    定位此条目
                  </button>
                  {row.phase !== "completed" && (
                    <>
                      <button
                        type="button"
                        className="button"
                        disabled={locked || !selected.has(row.id)}
                        onClick={() => decide(row.id, "remove")}
                      >
                        从本次选择移除
                      </button>
                      <button
                        type="button"
                        className="button"
                        disabled={
                          locked ||
                          row.status === "error" ||
                          row.status === "duplicate"
                        }
                        onClick={() => decide(row.id, "choose")}
                      >
                        本次仅采用此项
                      </button>
                    </>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      </div>
      <button
        type="button"
        className="button"
        disabled={locked || !onReview}
        onClick={() => void review(new Set(selected))}
      >
        重新预检本次选择
      </button>
      {!onReview && (
        <p>当前入口尚未接入会话重新预检，选择变更仅作为本地草稿。</p>
      )}
      {progress.message && (
        <p role={progress.phase === "failed" ? "alert" : "status"}>
          {pending
            ? "处理中："
            : progress.phase === "failed"
              ? "处理失败，问题保留："
              : ""}
          {progress.message}
        </p>
      )}
    </section>
  );
}
