// 小窗和完整任务页共用真实快照、诊断和操作，不复制任务状态。修改于 2026-11-28。
// 修改日期：2026-12-08。APX 后台缓存沿用任务面板的暂停、取消与重试入口。
import { useState, type ReactNode } from "react";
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
import type { UpdateFeedback } from "../core/domain/updateFeedback";
import { UpdateFeedbackRecords } from "./UpdateFeedbackRecords";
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
  updateFeedback?: UpdateFeedback[];
};

export function TaskPanel({
  tasks: snapshots,
  loading,
  error,
  onRefresh,
  reminders,
  updateFeedback = [],
}: TaskPanelProps) {
  const { api, act, busy, notice, setNotice } = useActions();
  const [actionTaskId, setActionTaskId] = useState("");
  const tasks = [...snapshots].reverse();
  const records = [
    ...tasks.filter(activeTask),
    ...(updateFeedback.length ? [updateFeedback] : []),
    ...tasks.filter((task) => !activeTask(task)),
  ];
  const actOnTask = (
    id: string,
    operation: () => Promise<unknown>,
    success: string,
  ) => {
    setActionTaskId(id);
    setNotice("");
    void act(operation, success, { refresh: "tasks" });
  };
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
        {loading && (
          <div className="task-empty" role="status">
            <LoaderCircle className="spin" size={24} />
            <p>正在读取任务…</p>
          </div>
        )}
        {!loading && !records.length && !error && !reminders && (
          <div className="task-empty">
            <ListTodo size={28} />
            <strong>暂无任务</strong>
            <p>下载、提取与安装的进度会显示在这里。</p>
          </div>
        )}
        {records.length > 0 && (
          <div className="task-list">
            {records.map((t) => {
              if (Array.isArray(t))
                return (
                  <UpdateFeedbackRecords key="update-results" entries={t} />
                );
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
                    {notice && actionTaskId === t.id && (
                      <p className="inline-notice" role="status">
                        {notice}
                      </p>
                    )}
                  </div>
                  <div className="task-controls">
                    {t.canCancel && (
                      <button
                        className="button"
                        disabled={busy}
                        onClick={() =>
                          actOnTask(
                            t.id,
                            () => api.cancel(t.id),
                            "已请求取消，正在等待安全检查点。",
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
                        "apx-prefetch",
                        "update-download",
                        "aux-install",
                      ].includes(t.kind) && (
                        <button
                          className="button"
                          disabled={busy}
                          onClick={() =>
                            actOnTask(
                              t.id,
                              () => api.command(IPC.task_pause, { id: t.id }),
                              "正在暂停，已下载内容将保留",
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
                          actOnTask(
                            t.id,
                            () => api.command(IPC.task_retry, { id: t.id }),
                            "重试任务已加入队列",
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
      {notice && !tasks.some((task) => task.id === actionTaskId) && (
        <div className="inline-notice" role="status">
          {notice}
        </div>
      )}
    </div>
  );
}
