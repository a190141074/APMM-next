// 浏览器任务使用可取消计时器模拟队列，任何结果都不写入游戏或磁盘。
import { IPC } from "./commands";
import { mockManagement } from "./mockManagement";
import { mockPackageCommit } from "./mockPackages";
import type { TaskSnapshot } from "./generated/TaskSnapshot";
import type { WorkspaceSnapshot } from "./generated/WorkspaceSnapshot";

const tasks = new WeakMap<WorkspaceSnapshot, TaskSnapshot[]>();
const listeners = new Set<(task: TaskSnapshot) => void>();
export function listenMockTasks(handler: (task: TaskSnapshot) => void) {
  listeners.add(handler);
  return () => {
    listeners.delete(handler);
  };
}
function emit(task: TaskSnapshot) {
  listeners.forEach((handler) => handler(structuredClone(task)));
}
const supported = new Set([
  "preset-create",
  "package-export",
  "quick-export",
  "package-commit",
  "images-import",
]);
/** 模拟任务先进入队列；取消后计时器不得再执行状态变更。 */
export function mockTasks(
  command: string,
  input: Record<string, any>,
  workspace: WorkspaceSnapshot,
) {
  let rows = tasks.get(workspace);
  if (!rows) tasks.set(workspace, (rows = []));
  if (command === IPC.tasks_list)
    return { handled: true, value: structuredClone(rows) };
  if (command === IPC.task_cancel) {
    const task = rows.find((row) => row.id === input.id);
    if (task?.canCancel)
      Object.assign(task, {
        status: "cancelled",
        phase: "cancelled",
        message: "预览任务已取消",
        canCancel: false,
        revision: task.revision + 1,
      });
    if (task) emit(task);
    return { handled: true };
  }
  if (command !== IPC.task_execute) return { handled: false };
  if (!supported.has(input.kind))
    throw Error("此任务尚未提供浏览器模拟，请在桌面应用执行");
  const args = structuredClone(input.args || {});
  const task: TaskSnapshot = {
    id: crypto.randomUUID(),
    title: input.title,
    kind: input.kind,
    status: "queued",
    phase: "queued",
    message: "浏览器预览任务，操作仅影响当前页",
    done: 0,
    total: null,
    speed: null,
    revision: 0,
    canCancel: true,
    canRetry: false,
    result: null,
  };
  rows.push(task);
  emit(task);
  setTimeout(() => {
    if (task.status !== "queued") return;
    Object.assign(task, { status: "running", phase: "preview", revision: 1 });
    setTimeout(() => {
      if (task.status !== "running") return;
      try {
        task.result =
          task.kind === "preset-create"
            ? mockManagement(IPC.preset_create, args, workspace).value
            : task.kind === "package-commit"
              ? mockPackageCommit(args, workspace)
              : task.kind === "images-import"
                ? (args.paths || []).map((file: string) => ({
                    file,
                    ok: true,
                    duplicate: true,
                  }))
                : {
                    files: args.items?.length || 0,
                    path: args.destination,
                    volumes: [],
                  };
        Object.assign(task, {
          status: "completed",
          phase: "done",
          done: 1,
          total: 1,
          message: "预览模拟完成，未写入本地文件或游戏",
        });
        emit(task);
        workspace.revision += 1;
      } catch (error) {
        Object.assign(task, {
          status: "failed",
          phase: "failed",
          message: String(error),
        });
      }
      task.canCancel = false;
      task.revision += 1;
      emit(task);
    }, 500);
  }, 100);
  return { handled: true, value: task.id };
}
