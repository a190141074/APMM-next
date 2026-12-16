import { IPC } from "../core/ipc/commands";
import { useEffect, useState, useCallback, useSyncExternalStore } from "react";
import {
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { appService, resourceApplyState } from "../core/services/app";
import { ResourceApplyBusyError } from "../core/domain/resourceApply";
import { createWorkspaceSync } from "../core/domain/workspaceSync";
import type { ResourceAction } from "../core/ipc/generated/ResourceAction";
import { syncTaskCompletion } from "../core/services/taskCompletion";
export { syncTaskCompletion } from "../core/services/taskCompletion";
import type { TaskSnapshot } from "../core/ipc/generated/TaskSnapshot";
import { errorText } from "../core/domain/resources";
import { reportFrontendError } from "../core/services/diagnostics";
import { mergeTasks, activeTask } from "../core/domain/tasks";
import { acceptWorkspaceSnapshot } from "../core/domain/workspace";
import type { WorkspaceSnapshot } from "../core/ipc/generated/WorkspaceSnapshot";
import type { DirectorySyncStatus } from "../core/ipc/generated/DirectorySyncStatus";
import type { DropEvent } from "../core/domain/dropImport";
// 同一 QueryClient 的事件和所有页面动作共用补取状态，避免同时重建整个工作区。
const workspaceSyncs = new WeakMap<
  QueryClient,
  ReturnType<typeof createWorkspaceSync>
>();
function workspaceSync(client: QueryClient) {
  let sync = workspaceSyncs.get(client);
  if (!sync) {
    sync = createWorkspaceSync({
      read: () => client.getQueryData<WorkspaceSnapshot>(["workspace"]),
      write: (snapshot) => client.setQueryData(["workspace"], snapshot),
      refresh: async () => {
        // 旧查询不能作为提交结果；静默取消且不回滚新事件，避免工作区短暂进入错误页。修改于 2026-11-29。
        await client.cancelQueries(
          { queryKey: ["workspace"], exact: true },
          { revert: false, silent: true },
        );
        return client.fetchQuery({
          queryKey: ["workspace"],
          queryFn: appService.snapshot,
          staleTime: 0,
          structuralSharing: (old, next) =>
            acceptWorkspaceSnapshot(
              old as WorkspaceSnapshot | undefined,
              next as WorkspaceSnapshot,
            ),
        });
      },
    });
    workspaceSyncs.set(client, sync);
  }
  return sync;
}
export function useWorkspace() {
  return useQuery({
    queryKey: ["workspace"],
    queryFn: appService.snapshot,
    staleTime: 15000,
    structuralSharing: (old, next) =>
      acceptWorkspaceSnapshot(
        old as WorkspaceSnapshot | undefined,
        next as WorkspaceSnapshot,
      ),
  });
}
export function useDirectorySync() {
  return useQuery<DirectorySyncStatus>({
    queryKey: ["directory-sync"],
    queryFn: () => appService.command(IPC.directory_sync_status),
    enabled: appService.native,
    staleTime: Infinity,
  });
}
// 实时事件可能先于首次列表到达。只有完整清单才能确定本工作区已有的终态历史。
const initialTaskHistory = new WeakMap<QueryClient, string[]>();
/** 应用入口持有唯一的事件订阅和轮询，页面共用同一份查询结果。 */
export function useTasks(observeEvents = false) {
  const client = useQueryClient();
  const q = useQuery({
    queryKey: ["tasks"],
    queryFn: async () => {
      const previous = client.getQueryData<TaskSnapshot[]>(["tasks"]);
      const incoming = await appService.tasks();
      if (!initialTaskHistory.has(client))
        initialTaskHistory.set(
          client,
          incoming.filter((task) => !activeTask(task)).map((task) => task.id),
        );
      if (previous) {
        const revisions = new Map(
          previous.map((task) => [task.id, task.revision]),
        );
        for (const task of incoming) {
          if (
            !activeTask(task) &&
            task.revision > (revisions.get(task.id) ?? -1)
          )
            void syncTaskCompletion(client, task).catch((error) =>
              reportFrontendError("ui.task.refresh", error),
            );
        }
      }
      return incoming;
    },
    refetchInterval: observeEvents ? 2000 : false,
    staleTime: 2000,
    structuralSharing: (old, next) =>
      mergeTasks(old as TaskSnapshot[] | undefined, next as TaskSnapshot[]),
  });
  useEffect(() => {
    if (!observeEvents) return;
    let disposed = false;
    let off: (() => void) | undefined;
    let offWorkspace: (() => void) | undefined;
    let offDelta: (() => void) | undefined;
    void appService
      .listenWorkspace((status) => {
        client.setQueryData<DirectorySyncStatus>(["directory-sync"], (old) =>
          old && old.revision > status.revision ? old : status,
        );
      })
      .then((f) => {
        if (disposed) f();
        else offWorkspace = f;
      });
    void appService
      .listenWorkspaceDelta((delta) => {
        const current = client.getQueryData<WorkspaceSnapshot>(["workspace"]);
        void workspaceSync(client)
          .accept(delta)
          .catch((error) => reportFrontendError("ui.workspace.delta", error));
        if (delta.revision > (current?.revision ?? 0))
          void client.invalidateQueries({ queryKey: ["preset-detail"] });
      })
      .then((f) => {
        if (disposed) f();
        else {
          offDelta = f;
          // 订阅建立与首次查询之间可能有事件，补取一次确保基线完整。
          void client.invalidateQueries({ queryKey: ["workspace"] });
        }
      });
    void appService
      .listenTasks((t) => {
        client.setQueryData<TaskSnapshot[]>(["tasks"], (old = []) => {
          const prior = old.find((x) => x.id === t.id);
          if (prior && prior.revision >= t.revision) return old;
          return [...old.filter((x) => x.id !== t.id), t];
        });
        if (!activeTask(t))
          void syncTaskCompletion(client, t).catch((error) =>
            reportFrontendError("ui.task.refresh", error),
          );
      })
      .then((f) => {
        if (disposed) f();
        else off = f;
      });
    return () => {
      disposed = true;
      off?.();
      offWorkspace?.();
      offDelta?.();
    };
  }, [client, observeEvents]);
  return { ...q, initialTerminalIds: initialTaskHistory.get(client) };
}
export function useActions() {
  const client = useQueryClient();
  const [actionsInFlight, setActionsInFlight] = useState(0);
  const [notice, setNotice] = useState("");
  const applyState = useSyncExternalStore(
    resourceApplyState.subscribe,
    resourceApplyState.getSnapshot,
    resourceApplyState.getSnapshot,
  );
  const act = useCallback(
    async <T>(
      action: () => Promise<T>,
      message = "操作完成",
      { refresh = true }: { refresh?: boolean | "tasks" } = {},
    ): Promise<T | undefined> => {
      setActionsInFlight((count) => count + 1);
      try {
        const result = await action();
        setNotice(message);
        if (refresh === "tasks") {
          await client.invalidateQueries({ queryKey: ["tasks"] });
        } else if (refresh) {
          await Promise.all([
            client.invalidateQueries({ queryKey: ["workspace"] }),
            client.invalidateQueries({ queryKey: ["tasks"] }),
          ]);
        }
        return result;
      } catch (e) {
        reportFrontendError("ui.action", e);
        setNotice(errorText(e));
        if (refresh === true)
          await client.invalidateQueries({ queryKey: ["workspace"] });
        return undefined;
      } finally {
        setActionsInFlight((count) => count - 1);
      }
    },
    [client],
  );
  const applyResources = useCallback(
    async (
      items: ResourceAction[],
      message = "应用状态已刷新",
    ): Promise<boolean> => {
      setActionsInFlight((count) => count + 1);
      try {
        const delta = await appService.apply(items);
        try {
          await workspaceSync(client).accept(delta);
          setNotice(message);
        } catch (error) {
          reportFrontendError("ui.apply.refresh", error);
          // 持久提交已经成功，刷新失败不能被误报成应用失败，也不能猜测 activeHash。
          setNotice("应用已完成，界面刷新失败：" + errorText(error));
        }
        void client.invalidateQueries({ queryKey: ["preset-detail"] });
        return true;
      } catch (error) {
        setNotice(errorText(error));
        if (!(error instanceof ResourceApplyBusyError)) {
          reportFrontendError("ui.apply", error);
          await workspaceSync(client)
            .accept(null)
            .catch((refreshError) =>
              reportFrontendError("ui.apply.recover", refreshError),
            );
        }
        return false;
      } finally {
        setActionsInFlight((count) => count - 1);
      }
    },
    [client],
  );
  return {
    act,
    acceptWorkspaceDelta: workspaceSync(client).accept,
    applyResources,
    busy: actionsInFlight > 0,
    notice,
    setNotice,
    pending: applyState.pending,
    pendingTargets: applyState.pendingTargets,
    api: appService,
  };
}
export function useDrop(handler: (event: DropEvent) => void) {
  useEffect(() => {
    let disposed = false;
    let off: (() => void) | undefined;
    void appService.onDrop(handler).then((f) => {
      if (disposed) f();
      else off = f;
    });
    return () => {
      disposed = true;
      off?.();
    };
  }, [handler]);
}
export const useImage = () => appService.image;
export function useNativeWindow() {
  return appService.window;
}
export function useBackend<T = any>(
  name: string,
  args: Record<string, unknown> = {},
  options: { staleTime?: number } = {},
) {
  return useQuery<T>({
    queryKey: [name, args],
    queryFn: () => appService.command(name, args),
    retry: false,
    ...options,
  });
}
type PreviewCacheStatus = {
  expectedFiles: number;
  missingFiles: number;
  bundles: Array<{ localVersion?: string | null }>;
  message?: string;
  error?: string;
};
export function usePreviewStatus(enabled = appService.native) {
  return useQuery<PreviewCacheStatus>({
    queryKey: [IPC.preview_status, {}],
    queryFn: () => appService.command(IPC.preview_status),
    enabled,
    staleTime: Infinity,
  });
}
