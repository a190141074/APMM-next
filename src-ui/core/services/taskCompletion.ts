// Modified by OpenAI - 2026-12-10
// 任务事件、轮询补报与前台等待可能同时收到同一终态，共用按修订号去重的查询刷新。
// 修改日期：2026-12-08。后台缓存终态只刷新插件状态，不影响已完成的安装任务。
import type { QueryClient } from "@tanstack/react-query";
import { IPC } from "../ipc/commands";
import type { TaskSnapshot } from "../ipc/generated/TaskSnapshot";
import type { WorkspaceSnapshot } from "../ipc/generated/WorkspaceSnapshot";

function affectedQueries(kind: string): string[] {
  switch (kind) {
    case "candidate-similarity-scan":
      return [];
    case "candidate-similarity-clean":
      return ["workspace", IPC.candidate_trash_list];
    case "package-export":
    case "quick-export":
    case "aux-export":
    case "mod-preview":
    case "mod-preview-export":
    case "author-upload":
      return [];
    case "import-session":
      return ["workspace", "import-sessions"];
    case "workshop-install":
    case "workshop-uninstall":
      return ["workspace", IPC.workshop_list];
    case "preview":
      return ["workspace", IPC.preview_status];
    case "aux-run":
      return ["workspace", IPC.auxiliary_status];
    case "migration":
      return ["workspace", IPC.migration_status];
    case "aux-install":
      return [IPC.auxiliary_status];
    case "ui-preview-install":
      return [IPC.ui_preview_status];
    case "update-download":
      return [IPC.update_download_status];
    case "resource-index-update":
      return ["workspace", IPC.resource_index_status, "asset-workbench"];
    case "apx-install":
      return ["workspace", IPC.plugin_status];
    case "apx-restore":
    case "apx-cache":
    case "apx-prefetch":
    case "apx-export":
      return [IPC.plugin_status];
    default:
      return ["workspace"];
  }
}

const completions = new WeakMap<
  QueryClient,
  Map<string, { revision: number; done: Promise<void> }>
>();

/** 同一任务的调用方共享刷新结果，刷新失败可由后续终态通知重试。 */
export function syncTaskCompletion(
  client: QueryClient,
  task: TaskSnapshot,
): Promise<void> {
  let records = completions.get(client);
  if (!records) completions.set(client, (records = new Map()));
  const previous = records.get(task.id);
  if (previous && previous.revision >= task.revision) return previous.done;
  if (
    task.kind === "images-import" &&
    typeof task.workspaceRevision === "number" &&
    (client.getQueryData<WorkspaceSnapshot>(["workspace"])?.revision ?? -1) >=
      task.workspaceRevision
  )
    return Promise.resolve();
  const workspaceCurrent =
    typeof task.workspaceRevision === "number" &&
    (client.getQueryData<WorkspaceSnapshot>(["workspace"])?.revision ?? -1) >=
      task.workspaceRevision;
  const done = Promise.all(
    affectedQueries(task.kind)
      .filter(
        (key) =>
          key !== "workspace" ||
          task.kind !== "candidate-similarity-clean" ||
          !workspaceCurrent,
      )
      .map((key) =>
        client.invalidateQueries({ queryKey: [key] }, { throwOnError: true }),
      ),
  )
    .then(() => undefined)
    .catch((error) => {
      if (records.get(task.id)?.revision === task.revision)
        records.delete(task.id);
      throw error;
    });
  records.set(task.id, { revision: task.revision, done });
  return done;
}
