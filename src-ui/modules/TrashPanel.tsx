// 恢复与收尾分开操作：恢复只补回候选，收尾仅处理后端凭据绑定的隔离副本。
// 修改记录：2026-11-26，补齐恢复完成后的待收尾状态和重试入口。
import { useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  candidateTrashService,
  type TrashRecord,
} from "../core/services/candidateTrash";
import { formatStorageBytes } from "../core/services/storageUsage";
import { Modal } from "../shared/Ui";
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
export function TrashRestoreConfirmation({
  record,
  pending,
  canRestore,
  error,
  returnFocus,
  onConfirm,
  onCancel,
}: {
  record: TrashRecord;
  pending: boolean;
  canRestore: boolean;
  error?: string;
  returnFocus: () => HTMLElement | null;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const cancelButton = useRef<HTMLButtonElement>(null);
  return (
    <Modal
      open
      role="alertdialog"
      title="确认恢复候选"
      closeDisabled={pending}
      onClose={onCancel}
      initialFocus={() => cancelButton.current}
      returnFocus={returnFocus}
    >
      <div className="wizard-body">
        <p>
          将“{record.sourceName}”恢复到原槽位 {record.slot.canonical}。
        </p>
        <code>{record.originalPath}</code>
        <p>
          不会覆盖不同内容的文件，也不会自动应用到游戏。当前候选和游戏搭配保持各自状态。
        </p>
        {error && (
          <p role="alert" className="danger">
            {error}
          </p>
        )}
        <div className="action-row">
          <button
            ref={cancelButton}
            className="button"
            disabled={pending}
            onClick={onCancel}
          >
            取消
          </button>
          <button
            className="button primary"
            disabled={pending || !canRestore}
            onClick={onConfirm}
          >
            {pending ? "正在恢复…" : "确认恢复"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
export function TrashPanel() {
  const client = useQueryClient();
  const rows = useQuery({
    queryKey: ["candidate_trash_list"],
    queryFn: candidateTrashService.list,
    retry: false,
  });
  const [selected, setSelected] = useState<TrashRecord | null>(null);
  const refreshButton = useRef<HTMLButtonElement>(null);
  const sourceSummary = useRef<HTMLElement | null>(null);
  const restoring = useRef(false);
  const current =
    selected && rows.data?.find((record) => record.id === selected.id);
  const changed = async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: ["candidate_trash_list"] }),
      client.invalidateQueries({ queryKey: ["workspace"] }),
      client.invalidateQueries({ queryKey: ["storage_usage"] }),
    ]);
  };
  const restore = useMutation({
    mutationFn: candidateTrashService.restore,
    onSuccess: async () => {
      await changed();
      setSelected(null);
    },
    onError: () => void rows.refetch(),
    onSettled: () => {
      restoring.current = false;
    },
  });
  const cleanup = useMutation({
    mutationFn: candidateTrashService.retryCleanup,
    onSuccess: changed,
    onError: () => void rows.refetch(),
  });
  return (
    <section className="settings-card" aria-labelledby="candidate-trash-title">
      <h2 id="candidate-trash-title">候选回收记录</h2>
      <p>
        保留候选资料和校验载荷。恢复前需确认；收尾重试只处理原根、原文件身份仍一致的隔离副本。
      </p>
      <button
        ref={refreshButton}
        className="button"
        disabled={rows.isFetching}
        onClick={() => void rows.refetch()}
      >
        刷新回收记录
      </button>
      {rows.isPending && <p role="status">正在读取回收记录…</p>}
      {rows.isError && (
        <p className="danger" role="alert">
          {message(rows.error)}
        </p>
      )}
      {rows.data?.length === 0 && <p>暂无候选回收记录。</p>}
      {rows.data?.map((record) => (
        <details className="update-notes" key={record.id}>
          <summary>
            {record.sourceName} · {status(record.status)} ·{" "}
            {formatStorageBytes(record.bytes)}
          </summary>
          <p>
            原槽位 {record.slot.canonical} · 移除时共享引用{" "}
            {record.sharedReferences}
            {record.wasActive ? " · 移除时正在应用" : ""}
          </p>
          <code>{record.originalPath}</code>
          {record.error && <p className="danger">{record.error}</p>}
          <div className="action-row">
            <button
              className="button"
              aria-label={`恢复 ${record.sourceName}`}
              disabled={
                !record.canRestore || restore.isPending || cleanup.isPending
              }
              onClick={(event) => {
                restore.reset();
                sourceSummary.current =
                  event.currentTarget
                    .closest("details")
                    ?.querySelector("summary") ?? null;
                setSelected(record);
              }}
            >
              恢复候选
            </button>
            {["cleanup-pending", "restored-pending-cleanup"].includes(
              record.status,
            ) && (
              <button
                className="button"
                disabled={
                  !record.canRetryCleanup ||
                  restore.isPending ||
                  cleanup.isPending
                }
                onClick={() => cleanup.mutate(record.id)}
              >
                重试收尾
              </button>
            )}
          </div>
          {cleanup.isError && cleanup.variables === record.id && (
            <p className="danger" role="alert">
              {message(cleanup.error)}
            </p>
          )}
          {["cleanup-pending", "restored-pending-cleanup"].includes(
            record.status,
          ) &&
            !record.canRetryCleanup && (
              <p>
                重试凭据已失效或身份发生变化，恢复材料继续保留。请重新核对诊断。
              </p>
            )}
        </details>
      ))}
      {selected && (
        <TrashRestoreConfirmation
          record={current || selected}
          pending={restore.isPending}
          canRestore={Boolean(current?.canRestore) && !rows.isError}
          error={
            restore.isPending
              ? undefined
              : rows.isError
                ? "无法核对当前记录，请取消后刷新回收记录。"
                : !current?.canRestore
                  ? "这条记录已发生变化，当前无法恢复。"
                  : restore.isError
                    ? message(restore.error)
                    : undefined
          }
          returnFocus={() =>
            sourceSummary.current?.isConnected
              ? sourceSummary.current
              : refreshButton.current
          }
          onConfirm={() => {
            // Mutation 的界面通知异步到达，首个提交须立即挡住重复按键与关闭。
            if (current?.canRestore && !rows.isError && !restoring.current) {
              restoring.current = true;
              restore.mutate(current.id);
            }
          }}
          onCancel={() => {
            if (!restoring.current) setSelected(null);
          }}
        />
      )}
    </section>
  );
}
