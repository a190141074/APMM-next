// 恢复与收尾分开操作：恢复只补回候选，收尾仅处理后端凭据绑定的隔离副本。
// 修改记录：2026-11-26，补齐恢复完成后的待收尾状态和重试入口。
import { useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  candidateTrashService,
  type TrashRecord,
} from "../core/services/candidateTrash";
import { formatStorageBytes } from "../core/services/storageUsage";
import "./trash-panel.css";

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}
function status(value: string) {
  return (
    (
      {
        ready: "可恢复",
        "cleanup-pending": "已移除，待收尾",
        restored: "已恢复",
        "restored-pending-cleanup": "已恢复，隔离副本待收尾",
        aborted: "未完成移除，已回滚",
        prepared: "移除中断，待核对",
        quarantined: "移除中断，待核对",
        restoring: "恢复中断，待核对",
        error: "记录不可用，材料已保留",
      } as Record<string, string>
    )[value] || value
  );
}

type Operation = { id: string; action: "restore" | "retryCleanup" };
const recordsKey = ["candidate_trash_list"];

export function TrashPanel() {
  const client = useQueryClient();
  const rows = useQuery({
    queryKey: recordsKey,
    queryFn: candidateTrashService.list,
    retry: false,
  });
  const submitting = useRef(false);
  const operation = useMutation({
    mutationFn: ({ id, action }: Operation) =>
      candidateTrashService[action](id),
    onSuccess: async () => {
      await Promise.all([
        client.invalidateQueries({ queryKey: recordsKey }),
        client.invalidateQueries({ queryKey: ["workspace"] }),
        client.invalidateQueries({ queryKey: ["storage_usage"] }),
      ]);
    },
    onError: () => client.invalidateQueries({ queryKey: recordsKey }),
    onSettled: () => {
      submitting.current = false;
    },
  });
  const busy = rows.isFetching || operation.isPending;
  const blocked = busy || rows.isError;

  function submit(record: TrashRecord, action: Operation["action"]) {
    const allowed =
      action === "restore" ? record.canRestore : record.canRetryCleanup;
    // React Query 的通知晚于点击，两个入口共用同步锁，直到记录回读完成。
    if (!allowed || blocked || submitting.current) return;
    submitting.current = true;
    operation.mutate({ id: record.id, action });
  }

  return (
    <section className="settings-card" aria-labelledby="candidate-trash-title">
      <h2 id="candidate-trash-title">候选回收记录</h2>
      <p>
        恢复只补回原槽位的候选，不会覆盖不同内容的文件，也不会自动应用到游戏。重试收尾只处理原根和文件身份仍一致的隔离副本。
      </p>
      <button
        type="button"
        className="button"
        disabled={busy}
        onClick={() => {
          if (submitting.current) return;
          operation.reset();
          void rows.refetch();
        }}
      >
        {rows.isFetching && !operation.isPending ? "正在刷新…" : "刷新回收记录"}
      </button>
      {rows.isPending && <p role="status">正在读取回收记录…</p>}
      {rows.isError && (
        <p className="danger" role="alert">
          无法核对回收记录，请刷新后重试。{message(rows.error)}
        </p>
      )}
      {!rows.isError && rows.data?.length === 0 && <p>暂无候选回收记录。</p>}
      {rows.data?.map((record) => {
        const current = operation.variables?.id === record.id;
        const pending =
          current && operation.isPending && operation.variables.action;
        const needsCleanup =
          record.status === "cleanup-pending" ||
          record.status === "restored-pending-cleanup";
        const error =
          current && operation.isError
            ? message(operation.error)
            : record.error;
        const state =
          record.status === "ready" && !record.canRestore
            ? "记录不可用"
            : status(record.status);
        const slotId = `trash-slot-${record.id}`;
        return (
          <article className="trash-record" key={record.id}>
            <div className="trash-record-heading">
              <div className="trash-record-info">
                <strong>{record.sourceName}</strong>
                <span id={slotId}>
                  原槽位 {record.slot.canonical || "未知"}
                </span>
              </div>
              <span role="status">
                {pending
                  ? pending === "restore"
                    ? "正在恢复…"
                    : "正在收尾…"
                  : state}
              </span>
              <div className="trash-record-actions">
                <button
                  type="button"
                  className="button"
                  aria-label={`恢复 ${record.sourceName}`}
                  aria-describedby={slotId}
                  disabled={blocked || !record.canRestore}
                  onClick={() => submit(record, "restore")}
                >
                  恢复候选
                </button>
                {needsCleanup && (
                  <button
                    type="button"
                    className="button"
                    aria-describedby={slotId}
                    disabled={blocked || !record.canRetryCleanup}
                    onClick={() => submit(record, "retryCleanup")}
                  >
                    重试收尾
                  </button>
                )}
              </div>
            </div>
            {!pending && error && (
              <p className="danger" role="alert">
                {error}
              </p>
            )}
            {needsCleanup && !record.canRetryCleanup && (
              <p>
                重试凭据已失效或身份发生变化，恢复材料继续保留。请重新核对诊断。
              </p>
            )}
            <details>
              <summary aria-describedby={slotId}>详情</summary>
              <p>
                {formatStorageBytes(record.bytes)} · 移除时共享引用{" "}
                {record.sharedReferences}
                {record.wasActive ? " · 移除时正在应用" : ""}
              </p>
              <code>{record.originalPath}</code>
            </details>
          </article>
        );
      })}
    </section>
  );
}
