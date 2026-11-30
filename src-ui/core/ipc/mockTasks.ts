// 浏览器任务按工作区串行模拟排队、进度和取消；最终提交只改变当前页内存。
import { IPC } from "./commands";
import { mockManagement } from "./mockManagement";
import { mockPackageCommit } from "./mockPackages";
import { MOCK_PLUGIN_TASK_KINDS, commitMockPluginTask } from "./mockPlugins";
import { MOCK_APX_TASK_KINDS, commitMockApxTask } from "./mockApx";
import {
  MOCK_WORKSHOP_TASK_KINDS,
  commitMockWorkshopTask,
} from "./mockWorkshop";
import { executeMockImportSessionTask } from "./mockImportSessions";
import type { TaskSnapshot } from "./generated/TaskSnapshot";
import type { WorkspaceSnapshot } from "./generated/WorkspaceSnapshot";

type Queue = {
  rows: TaskSnapshot[];
  args: Map<string, Record<string, any>>;
  active: string | null;
};
const queues = new WeakMap<WorkspaceSnapshot, Queue>();
const listeners = new WeakMap<
  WorkspaceSnapshot,
  Set<(task: TaskSnapshot) => void>
>();
export function listenMockTasks(
  handler: (task: TaskSnapshot) => void,
  workspace: WorkspaceSnapshot,
) {
  let current = listeners.get(workspace);
  if (!current) listeners.set(workspace, (current = new Set()));
  current.add(handler);
  return () => {
    current.delete(handler);
  };
}
function emit(task: TaskSnapshot, workspace: WorkspaceSnapshot) {
  listeners
    .get(workspace)
    ?.forEach((handler) => handler(structuredClone(task)));
}
const supported = new Set<string>([
  "preset-create",
  "package-export",
  "quick-export",
  "package-commit",
  "images-import",
  "import-session",
  ...MOCK_PLUGIN_TASK_KINDS,
  ...MOCK_APX_TASK_KINDS,
  ...MOCK_WORKSHOP_TASK_KINDS,
]);
function commit(
  kind: string,
  args: Record<string, any>,
  workspace: WorkspaceSnapshot,
): any {
  if (MOCK_PLUGIN_TASK_KINDS.some((value) => value === kind))
    return commitMockPluginTask(kind, args, workspace);
  if (MOCK_APX_TASK_KINDS.some((value) => value === kind))
    return commitMockApxTask(kind, args, workspace);
  if (MOCK_WORKSHOP_TASK_KINDS.includes(kind))
    return commitMockWorkshopTask(kind, args, workspace);
  if (kind === "import-session")
    return executeMockImportSessionTask(kind, args, workspace);
  if (kind === "preset-create")
    return mockManagement(IPC.preset_create, args, workspace).value;
  if (kind === "package-commit") return mockPackageCommit(args, workspace);
  if (kind === "images-import") {
    const files = new Map(
      workspace.resources.flatMap((row) =>
        row.files.map((file) => [file.path, file] as const),
      ),
    );
    return (args.paths || []).map((path: string) => {
      const source = files.get(path);
      const target = args.targets?.[path];
      const row = workspace.resources.find(
        (item) =>
          item.entityId === target?.heroId &&
          item.section === target?.sectionKey &&
          item.canonical === target?.canonical,
      );
      if (!source || !row)
        return { file: path, ok: false, reason: "预览来源或目标部位不存在" };
      const duplicate = row.files.some((file) => file.hash === source.hash);
      if (!duplicate)
        row.files.push({
          hash: source.hash,
          sourceName: source.sourceName,
          path: source.path,
        });
      return { file: source.sourceName, ok: true, duplicate, applied: false };
    });
  }
  return {
    files: args.items?.length || 0,
    path: args.destination,
    volumes: [],
    simulated: true,
  };
}

/** 单一活动任务模拟桌面写入队列；取消检查覆盖排队和每个进度阶段。 */
function pump(queue: Queue, workspace: WorkspaceSnapshot) {
  if (queue.active) return;
  const task = queue.rows.find((row) => row.status === "queued");
  if (!task) return;
  queue.active = task.id;
  const finish = () => {
    queue.args.delete(task.id);
    queue.active = null;
    pump(queue, workspace);
  };
  let stage = 0;
  const advance = () => {
    if (task.status === "cancelled") {
      finish();
      return;
    }
    if (stage < 3) {
      task.status = "running";
      task.phase = ["preview-check", "preview-transfer", "preview-prepare"][
        stage
      ];
      task.message = ["模拟检查与预检", "模拟处理资源", "准备提交当前页状态"][
        stage
      ];
      task.done = stage++;
      task.total = 3;
      task.revision++;
      emit(task, workspace);
      setTimeout(advance, 180);
      return;
    }
    // 取消和提交之间没有异步间隙，提交期拒绝取消，避免接受取消后继续修改状态。
    task.canCancel = false;
    task.phase = "committing";
    task.revision++;
    emit(task, workspace);
    try {
      task.result = commit(task.kind, queue.args.get(task.id) || {}, workspace);
      workspace.revision++;
      Object.assign(task, {
        status: "completed",
        phase: "done",
        done: 3,
        total: 3,
        message: "浏览器预览模拟完成，未写入本地文件或游戏",
      });
    } catch (error) {
      Object.assign(task, {
        status: "failed",
        phase: "failed",
        message: String(error),
      });
    }
    task.revision++;
    emit(task, workspace);
    finish();
  };
  setTimeout(advance, 100);
}

/** 只接受明确支持的预览任务，不能把未知桌面命令伪装成成功。 */
export function mockTasks(
  command: string,
  input: Record<string, any>,
  workspace: WorkspaceSnapshot,
) {
  let queue = queues.get(workspace);
  if (!queue)
    queues.set(
      workspace,
      (queue = { rows: [], args: new Map(), active: null }),
    );
  if (command === IPC.tasks_list)
    return { handled: true, value: structuredClone(queue.rows) };
  if (command === IPC.task_cancel) {
    const task = queue.rows.find((row) => row.id === input.id);
    if (task?.canCancel) {
      Object.assign(task, {
        status: "cancelled",
        phase: "cancelled",
        message: "预览任务已取消",
        canCancel: false,
        revision: task.revision + 1,
      });
      emit(task, workspace);
      if (queue.active !== task.id) queue.args.delete(task.id);
    }
    return { handled: true };
  }
  if (command !== IPC.task_execute) return { handled: false };
  if (!supported.has(input.kind))
    throw Error("此任务尚未提供浏览器模拟，请在桌面应用执行");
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
  queue.rows.push(task);
  queue.args.set(task.id, structuredClone(input.args || {}));
  emit(task, workspace);
  pump(queue, workspace);
  return { handled: true, value: task.id };
}
