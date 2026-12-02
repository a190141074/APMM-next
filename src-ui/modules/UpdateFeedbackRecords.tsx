// 最近的更新结果直接展示，读过的历史按需展开，保留正常后台任务的浏览位置。
import { useState } from "react";
import { AlertTriangle, CheckCircle2, ListTodo } from "lucide-react";
import {
  updateFeedbackLabel,
  type UpdateFeedback,
} from "../core/domain/updateFeedback";
import { Badge } from "../shared/Ui";

function UpdateFeedbackCard({ entry }: { entry: UpdateFeedback }) {
  const { title, tone } = updateFeedbackLabel(entry.status);
  return (
    <article className="task-card" aria-label="软件更新结果">
      <div
        className={`task-icon task-feedback-${tone || "neutral"}`}
        aria-hidden="true"
      >
        {tone === "success" ? (
          <CheckCircle2 />
        ) : tone ? (
          <AlertTriangle />
        ) : (
          <ListTodo />
        )}
      </div>
      <div className="task-body">
        <div className="section-heading">
          <h3>{title}</h3>
          {entry.version && <Badge>v{entry.version}</Badge>}
        </div>
        <p>{entry.message || entry.status}</p>
      </div>
    </article>
  );
}

export function UpdateFeedbackRecords({
  entries,
}: {
  entries: UpdateFeedback[];
}) {
  const [latest, ...older] = entries;
  const [open, setOpen] = useState(() => older.some((entry) => !entry.read));
  return (
    <>
      <UpdateFeedbackCard entry={latest} />
      {older.length > 0 && (
        <details
          className="update-feedback-history"
          open={open}
          onToggle={(e) => setOpen(e.currentTarget.open)}
        >
          <summary>历史更新记录（{older.length}）</summary>
          {open &&
            older.map((entry) => (
              <UpdateFeedbackCard key={entry.id} entry={entry} />
            ))}
        </details>
      )}
    </>
  );
}
