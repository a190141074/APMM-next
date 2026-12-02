// 任务小窗提供轻量查看和完整页面入口，任务状态仍由宿主唯一维护。修改于 2026-11-28。
import * as Popover from "@radix-ui/react-popover";
import { ListTodo, Maximize2, X } from "lucide-react";
import { activeTask } from "../core/domain/tasks";
import { TaskPanel, type TaskPanelProps } from "./TaskPanel";

export function TaskPopover({
  open,
  onOpenChange,
  onExpand,
  attentionCount = 0,
  ...panel
}: TaskPanelProps & {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onExpand?: () => void;
  attentionCount?: number;
}) {
  const running = panel.tasks.filter(activeTask).length;
  const count = running + attentionCount;
  const summary = [
    running ? running + " 项进行中" : "",
    attentionCount ? attentionCount + " 项提醒" : "",
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      <Popover.Trigger asChild>
        <button
          className="icon-button task-trigger"
          aria-label="任务进程"
          title={summary || "任务进程"}
        >
          <ListTodo size={16} />
          {count > 0 && <span className="task-count">{count}</span>}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="task-popover"
          side="bottom"
          align="end"
          sideOffset={8}
          collisionPadding={12}
          aria-labelledby="task-popover-title"
        >
          <div className="task-popover-heading">
            <h2 id="task-popover-title">任务进程</h2>
            <span>{summary || "后台任务"}</span>
            {onExpand && (
              <button
                className="icon-button"
                aria-label="展开任务进程"
                title="打开完整任务页"
                onClick={onExpand}
              >
                <Maximize2 size={15} />
              </button>
            )}
            <Popover.Close asChild>
              <button className="icon-button" aria-label="关闭任务进程">
                <X size={16} />
              </button>
            </Popover.Close>
          </div>
          <TaskPanel {...panel} />
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
