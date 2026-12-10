// 仅记录用户看过的任务 ID，结果与进度始终取自宿主任务快照。
// Modified by OpenAI - 2026-12-10。自动后台缓存保留历史，但不增加用户未读提醒。
import { useEffect, useRef, useState } from "react";
import { activeTask } from "../core/domain/tasks";
import type { TaskSnapshot } from "../core/ipc/generated/TaskSnapshot";

type ReadStorage = Pick<Storage, "getItem" | "setItem">;

/** 首次使用从已有历史开始。之后只有用户查看任务时，才把新终态标为已读。 */
export function createTaskAttention(
  workspace: string,
  initialTerminalIds: string[],
  storage: ReadStorage,
) {
  const key = "apmm.task-history.read." + workspace;
  let read = new Set(initialTerminalIds);
  let saved = false;
  try {
    const stored: unknown = JSON.parse(storage.getItem(key) ?? "null");
    if (Array.isArray(stored) && stored.every((id) => typeof id === "string")) {
      read = new Set(stored);
      saved = true;
    }
  } catch {
    // 损坏或不可读时从当前历史重新开始。
  }

  return (tasks: TaskSnapshot[], visible: boolean) => {
    let count = 0;
    let changed = false;
    for (const task of tasks) {
      if (task.kind === "apx-prefetch") continue;
      if (activeTask(task) || read.has(task.id)) continue;
      if (visible) {
        read.add(task.id);
        changed = true;
      } else {
        count++;
      }
    }
    if (!saved || changed) {
      saved = true;
      try {
        // 原生历史按任务 ID 倒序保留最近 200 项，会话内仍记住之前看过的结果。
        storage.setItem(key, JSON.stringify([...read].sort().slice(-200)));
      } catch {
        // 存储不可用时仍保留本次会话的已读状态。
      }
    }
    return count;
  };
}

export function useTaskAttention(
  tasks: TaskSnapshot[] | undefined,
  visible: boolean,
  workspace: string | undefined,
  initialTerminalIds: string[] | undefined,
) {
  const tracker = useRef<{
    workspace: string;
    update: ReturnType<typeof createTaskAttention>;
  }>();
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!workspace || !tasks || !initialTerminalIds) return;
    if (tracker.current?.workspace !== workspace) {
      tracker.current = {
        workspace,
        update: createTaskAttention(
          workspace,
          initialTerminalIds,
          localStorage,
        ),
      };
    }
    setCount(tracker.current.update(tasks, visible));
  }, [workspace, tasks, visible, initialTerminalIds]);
  return visible || tracker.current?.workspace !== workspace ? 0 : count;
}
