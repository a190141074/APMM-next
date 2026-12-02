// 完整任务页与标题栏小窗共用任务面板，切页不会取消后台任务。修改于 2026-11-28。
import { RefreshCw } from "lucide-react";
import { activeTask } from "../core/domain/tasks";
import { TaskPanel, type TaskPanelProps } from "./TaskPanel";
import "./TaskPage.css";

export function TaskPage(props: TaskPanelProps) {
  const running = props.tasks.filter(activeTask).length;
  return (
    <section className="task-page" aria-labelledby="task-page-title">
      <header className="page-heading">
        <div>
          <div className="eyebrow">TASKS</div>
          <h1 id="task-page-title">任务进程</h1>
          <p>
            {running} 项进行中 · 共{" "}
            {props.tasks.length + (props.updateFeedback?.length || 0)}{" "}
            项记录。切换页面后任务继续运行。
          </p>
        </div>
        <button
          className="button"
          disabled={props.loading}
          onClick={props.onRefresh}
        >
          <RefreshCw size={15} />
          刷新任务
        </button>
      </header>
      <TaskPanel {...props} />
    </section>
  );
}
