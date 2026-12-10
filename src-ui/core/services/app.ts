// Modified by OpenAI - 2026-12-10
import { IPC, EVENTS } from "../ipc/commands";
import * as transport from "../ipc/transport";
import { mockCall, demo } from "../ipc/mock";
import { listenMockTasks } from "../ipc/mockTasks";
import type { WorkspaceSnapshot } from "../ipc/generated/WorkspaceSnapshot";
import type { ResourceAction } from "../ipc/generated/ResourceAction";
import type { TaskSnapshot } from "../ipc/generated/TaskSnapshot";
import type { DirectorySyncStatus } from "../ipc/generated/DirectorySyncStatus";
import type { WorkspaceDelta } from "../ipc/generated/WorkspaceDelta";
import type { ImageDropMatch } from "../ipc/generated/ImageDropMatch";
import type { DropTarget, DropResult } from "../domain/dropImport";
import { orderedQueue } from "../domain/applyQueue";
import { createResourceApplyState } from "../domain/resourceApply";
const enqueueApply = orderedQueue();
export const resourceApplyState = createResourceApplyState();
let latestWorkspaceRevision = 0;
let fileIntakeBusy = false;
// 优先接收任务终态事件，查询负责补上订阅前已结束或丢失的事件。修改于 2026-12-01。
async function waitTask(
  id: string,
  signal?: AbortSignal,
): Promise<TaskSnapshot> {
  let received: TaskSnapshot | undefined;
  let wake: (() => void) | undefined;
  const notify = () => wake?.();
  const finished = (task: TaskSnapshot) =>
    task.id === id && !["queued", "running"].includes(task.status);
  const off = await appService
    .listenTasks((task) => {
      if (finished(task)) {
        received = task;
        notify();
      }
    })
    .catch(() => undefined);
  signal?.addEventListener("abort", notify);
  try {
    while (!signal?.aborted) {
      if (received) return received;
      const task = (await call<TaskSnapshot[]>(IPC.tasks_list)).find(finished);
      if (task) return task;
      if (!received && !signal?.aborted)
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 1500);
          wake = () => {
            clearTimeout(timer);
            resolve();
          };
        });
    }
    throw new Error("已停止等待任务结果");
  } finally {
    signal?.removeEventListener("abort", notify);
    off?.();
  }
}
// 旧版命令的动态载荷在兼容边界集中转换；新契约使用生成类型。
export const call = <T = any>(
  name: string,
  args: Record<string, unknown> = {},
) =>
  transport.native ? transport.invoke<T>(name, args) : mockCall<T>(name, args);
export const appService = {
  snapshot: async () => {
    let result = await call<WorkspaceSnapshot>(IPC.workspace_snapshot);
    if (result.revision < latestWorkspaceRevision)
      result = await call<WorkspaceSnapshot>(IPC.workspace_snapshot);
    return result;
  },
  tasks: () => call<TaskSnapshot[]>(IPC.tasks_list),
  apply: (items: ResourceAction[]): Promise<WorkspaceDelta | null> => {
    const submitted = items.map((item) => ({ ...item }));
    return resourceApplyState.run(submitted, () =>
      enqueueApply(async () => {
        const delta = await call<WorkspaceDelta | null>(IPC.resources_apply, {
          items: submitted,
        });
        if (delta)
          latestWorkspaceRevision = Math.max(
            latestWorkspaceRevision,
            delta.revision,
          );
        return delta ?? null;
      }),
    );
  },
  task: (kind: string, title: string, args: Record<string, unknown> = {}) =>
    call<string>(IPC.task_execute, { kind, title, args }),
  cancel: (id: string) => call(IPC.task_cancel, { id }),
  waitTask,
  settings: (patch: Record<string, unknown>) =>
    call(IPC.settings_set, { patch }),
  command: call,
  listenTasks: async (handler: (task: TaskSnapshot) => void) =>
    transport.native
      ? transport.listen<TaskSnapshot>(EVENTS.taskProgress, (e) =>
          handler(e.payload),
        )
      : listenMockTasks(handler, demo),
  listenWorkspace: async (handler: (status: DirectorySyncStatus) => void) =>
    transport.native
      ? transport.listen<DirectorySyncStatus>(
          EVENTS.workspaceChanged,
          (event) => handler(event.payload),
        )
      : () => {},
  listenWorkspaceDelta: async (handler: (delta: WorkspaceDelta) => void) =>
    transport.native
      ? transport.listen<WorkspaceDelta>(EVENTS.workspaceUpdated, (event) => {
          latestWorkspaceRevision = Math.max(
            latestWorkspaceRevision,
            event.payload.revision,
          );
          handler(event.payload);
        })
      : () => {},
  onDrop: transport.fileDrop,
  get fileIntakeBusy() {
    return fileIntakeBusy;
  },
  /** 系统选择器与拖入共享提交入口，避免双击或交叠拖放重复入队。 */
  beginFileIntake() {
    if (fileIntakeBusy) return undefined;
    fileIntakeBusy = true;
    return () => {
      fileIntakeBusy = false;
    };
  },
  matchDrop: (paths: string[], catalogRevision?: string) =>
    call<ImageDropMatch[]>(IPC.images_match_drop, {
      paths,
      ...(catalogRevision ? { catalogRevision } : {}),
    }),
  importDrop: async (
    paths: string[],
    targets: Record<string, DropTarget>,
    signal?: AbortSignal,
    expectedHashes?: Record<string, string>,
    options: {
      dropMode?: boolean;
      taskTitle?: string;
      catalogRevision?: string;
      onComplete?: (task: TaskSnapshot) => void;
    } = {},
  ) => {
    const dropMode = options.dropMode ?? true;
    if (!transport.native && dropMode)
      throw new Error(
        "请在桌面版拖入本地 PNG／APMod；浏览器预览只展示拖入反馈。",
      );
    const id = await appService.task(
      "images-import",
      options.taskTitle || "拖入 PNG",
      {
        paths,
        targets,
        dropMode,
        expectedHashes,
        ...(options.catalogRevision
          ? { catalogRevision: options.catalogRevision }
          : {}),
      },
    );
    const task = await waitTask(id, signal);
    options.onComplete?.(task);
    if (task.status !== "completed") throw new Error(task.message);
    if (!Array.isArray(task.result)) throw new Error("图片导入结果无效");
    return task.result as unknown as DropResult[];
  },
  chooseDirectory: transport.pickDirectory,
  chooseFiles: transport.pickFiles,
  saveFile: transport.saveFile,
  image: transport.imageUrl,
  window: transport.windowAction,
  native: transport.native,
  openExternal: async (url: string) => {
    if (transport.native) await call(IPC.open_external, { url });
    else window.open(url, "_blank", "noopener,noreferrer");
  },
};
