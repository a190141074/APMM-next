// 标题栏小窗复用后端结果；明细和诊断按需展开，避免轮询时渲染整份清单。
import { useState } from "react";
import type { TaskSnapshot } from "../core/ipc/generated/TaskSnapshot";
import { activeTask } from "../core/domain/tasks";
import { bytes } from "../core/domain/resources";
import {
  describeTaskResult,
  taskPhaseLabel,
  taskResultDiagnostic,
  type ResultItem,
  type TaskResult,
} from "../core/domain/taskResults";
import "../task-results.css";

function ResultItems({ items, label }: { items: ResultItem[]; label: string }) {
  const [open, setOpen] = useState(false);
  const [limit, setLimit] = useState(20);
  if (!items.length) return null;
  return (
    <details
      className="task-result-items"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        {label}（{items.length}）
      </summary>
      {open && (
        <>
          <ol>
            {items.slice(0, limit).map((item) => (
              <li key={item.key}>
                <div className="task-result-item-heading">
                  <strong>{item.name}</strong>
                  <span>{item.category}</span>
                </div>
                <div className="task-result-item-phase">阶段：{item.phase}</div>
                <p>{item.reason}</p>
                {!!item.identity.length && (
                  <dl>
                    {item.identity.map(([label, value], index) => (
                      <div key={index}>
                        <dt>{label}</dt>
                        <dd>{value}</dd>
                      </div>
                    ))}
                  </dl>
                )}
              </li>
            ))}
          </ol>
          {items.length > limit && (
            <button className="button" onClick={() => setLimit(limit + 50)}>
              显示更多（剩余 {items.length - limit} 项）
            </button>
          )}
        </>
      )}
    </details>
  );
}

export function TaskStageFeedback({ task }: { task: TaskSnapshot }) {
  const transfer = task.kind === "update-download" && task.phase === "download";
  const hasTotal =
    typeof task.total === "number" &&
    Number.isFinite(task.total) &&
    (transfer ? task.total > 0 : task.total >= 0);
  const hasDone = Number.isFinite(task.done) && task.done >= 0;
  const amount = (value: number) =>
    transfer
      ? bytes(value)
      : value.toLocaleString("zh-CN", { maximumFractionDigits: 2 });
  return (
    <div className="task-stage-feedback">
      <span>阶段：{taskPhaseLabel(task.phase)}</span>
      <span>
        进度：
        {hasDone ? amount(task.done) : "未知"}
        {" / "}
        {hasTotal ? amount(task.total!) : "总量未知"}
      </span>
      <small>修订号：{task.revision}</small>
    </div>
  );
}

export function TaskResultDetails({
  task,
  result = describeTaskResult(task),
}: {
  task: TaskSnapshot;
  result?: TaskResult;
}) {
  const [diagnosticOpen, setDiagnosticOpen] = useState(false);
  if (activeTask(task)) return null;
  const hasResult = task.result !== null && task.result !== undefined;
  const attention = result.items.filter((item) => item.attention);
  const other = result.items.filter((item) => !item.attention);
  return (
    <section
      className={"task-result task-result-" + result.tone}
      aria-label="处理结果"
    >
      <strong className="task-result-heading">
        {result.known ? result.heading : "后端未提供可识别的结果明细"}
      </strong>
      {!!result.facts.length && (
        <dl className="task-result-facts">
          {result.facts.map(([label, value], index) => (
            <div key={index}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {result.notes.map((note, index) => (
        <p key={index}>{note}</p>
      ))}
      {task.status === "cancelled" && (
        <p>任务已取消；已返回的结果保留，未返回条目的完成情况未确认。</p>
      )}
      {task.status === "paused" && (
        <p>任务已暂停，现有进度不代表全部处理完成。</p>
      )}
      {task.status === "failed" && (
        <p>任务失败：{task.message || "后端未提供失败原因。"}</p>
      )}
      <ResultItems items={attention} label="异常与待核对项" />
      <ResultItems items={other} label="其余逐项结果" />
      {hasResult && (
        <details
          className="task-result-diagnostic"
          onToggle={(event) => setDiagnosticOpen(event.currentTarget.open)}
        >
          <summary>
            {result.known ? "原始结果诊断" : "展开原始结果诊断"}
          </summary>
          {diagnosticOpen && <pre>{taskResultDiagnostic(task.result)}</pre>}
        </details>
      )}
    </section>
  );
}
