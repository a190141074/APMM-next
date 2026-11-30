// 小窗和完整任务页共用真实快照、诊断和操作，不复制任务状态。修改于 2026-11-28。
import type { ReactNode } from "react";
import { IPC } from "../core/ipc/commands";
import type { TaskSnapshot } from "../core/ipc/generated/TaskSnapshot";
import { useActions } from "../hooks/useApp";
import { Badge } from "../shared/Ui";
import {
  CheckCircle2,
  AlertTriangle,
  LoaderCircle,
  XCircle,
  PauseCircle,
  ListTodo,
} from "lucide-react";
import { bytes } from "../core/domain/resources";
import { activeTask } from "../core/domain/tasks";
import {
  describeTaskResult,
  taskStatusFeedback,
} from "../core/domain/taskResults";
import { TaskResultDetails, TaskStageFeedback } from "./TaskResultDetails";
export type TaskPanelProps = {
  tasks: TaskSnapshot[];
  loading: boolean;
  error: Error | null;
  onRefresh: () => void;
  reminders?: ReactNode;
};

export function TaskPanel({
  tasks: snapshots,
  loading,
  error,
  onRefresh,
  reminders,
}: TaskPanelProps) {
  const { api, act, busy, notice } = useActions();
  const tasks = [...snapshots].reverse();
  return (
    <div className="task-panel">
      <div className="task-popover-scroll">
        {reminders}
        {error && (
          <div className="task-load-error" role="alert">
            读取任务失败：{error.message}
            <button className="button" onClick={onRefresh}>
              重新读取
            </button>
          </div>
        )}
        {loading ? (
          <div className="task-empty" role="status">
            <LoaderCircle className="spin" size={24} />
            <p>正在读取任务…</p>
          </div>
        ) : !tasks.length && !error ? (
          <div className="task-empty">
            <ListTodo size={28} />
            <strong>暂无任务</strong>
            <p>下载、提取与安装的进度会显示在这里。</p>
          </div>
        ) : (
          <div className="task-list">
            {tasks.map((t) => {
              const result = describeTaskResult(t);
              const feedback = taskStatusFeedback(t, result);
              return (
                <article className="task-card" key={t.id}>
                  <div
                    className={`task-icon ${t.status} task-feedback-${feedback.tone}`}
                    aria-hidden="true"
                  >
                    {activeTask(t) ? (
                      <LoaderCircle className="spin" />
                    ) : t.status === "completed" &&
                      ["danger", "warning"].includes(feedback.tone) ? (
                      <AlertTriangle />
                    ) : t.status === "completed" &&
                      feedback.tone === "neutral" ? (
                      <ListTodo />
                    ) : t.status === "completed" ? (
                      <CheckCircle2 />
                    ) : t.status === "paused" ? (
                      <PauseCircle />
                    ) : (
                      <XCircle />
                    )}
                  </div>
                  <div className="task-body">
                    <div className="section-heading">
                      <h3>{t.title}</h3>
                      <Badge
                        tone={feedback.tone === "neutral" ? "" : feedback.tone}
                      >
                        {feedback.label}
                      </Badge>
                    </div>
                    <p>{t.message}</p>
                    {t.status === "running" && (
                      <progress
                        aria-label={t.title + "任务进度"}
                        max={
                          typeof t.total === "number" &&
                          Number.isFinite(t.total) &&
                          t.total > 0
                            ? t.total
                            : undefined
                        }
                        value={
                          typeof t.total === "number" &&
                          Number.isFinite(t.total) &&
                          t.total > 0 &&
                          Number.isFinite(t.done) &&
                          t.done >= 0
                            ? t.done
                            : undefined
                        }
                      />
                    )}
                    <TaskStageFeedback task={t} />
                    {typeof t.speed === "number" &&
                      Number.isFinite(t.speed) &&
                      t.speed > 0 &&
                      t.status === "running" && (
                        <small> · {bytes(t.speed)}/s</small>
                      )}
                    <TaskResultDetails task={t} result={result} />
                  </div>
                  <div className="task-controls">
                    {t.canCancel && (
                      <button
                        className="button"
                        disabled={busy}
                        onClick={() =>
                          void act(
                            () => api.cancel(t.id),
                            "已请求取消，正在等待安全检查点。",
                            { refresh: "tasks" },
                          )
                        }
                      >
                        取消
                      </button>
                    )}
                    {t.canCancel &&
                      t.status === "running" &&
                      [
                        "preview",
                        "apx-cache",
                        "update-download",
                        "aux-install",
                      ].includes(t.kind) && (
                        <button
                          className="button"
                          disabled={busy}
                          onClick={() =>
                            void act(
                              () => api.command(IPC.task_pause, { id: t.id }),
                              "正在暂停，已下载内容将保留",
                              { refresh: "tasks" },
                            )
                          }
                        >
                          暂停
                        </button>
                      )}
                    {t.canRetry && (
                      <button
                        className="button primary"
                        disabled={busy}
                        onClick={() =>
                          void act(
                            () => api.command(IPC.task_retry, { id: t.id }),
                            "重试任务已加入队列",
                            { refresh: "tasks" },
                          )
                        }
                      >
                        {t.status === "paused" ? "继续" : "重试"}
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
      {notice && (
        <div className="inline-notice" role="status">
          {notice}
        </div>
      )}
    </div>
  );
}
