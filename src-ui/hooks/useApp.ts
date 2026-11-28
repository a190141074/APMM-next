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
import { PLUGIN_STATUS_KEYS } from "../core/services/pluginMarket";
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
export function useTasks() {
  const client = useQueryClient();
  const q = useQuery({
    queryKey: ["tasks"],
    queryFn: appService.tasks,
    refetchInterval: 2000,
    structuralSharing: (old, next) =>
      mergeTasks(old as TaskSnapshot[] | undefined, next as TaskSnapshot[]),
  });
  useEffect(() => {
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
        if (!activeTask(t)) {
          void client.invalidateQueries({ queryKey: ["workspace"] });
          if (t.kind === "import-session")
            void client.invalidateQueries({ queryKey: ["import-sessions"] });
          for (const key of [
            ...PLUGIN_STATUS_KEYS,
            IPC.plugin_status,
            IPC.workshop_list,
            IPC.update_download_status,
            IPC.migration_status,
          ])
            void client.invalidateQueries({ queryKey: [key] });
        }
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
  }, [client]);
  return q;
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
    ): Promise<T | undefined> => {
      setActionsInFlight((count) => count + 1);
      try {
        const result = await action();
        setNotice(message);
        await client.invalidateQueries({ queryKey: ["workspace"] });
        await client.invalidateQueries({ queryKey: ["tasks"] });
        return result;
      } catch (e) {
        reportFrontendError("ui.action", e);
        setNotice(errorText(e));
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
) {
  return useQuery<T>({
    queryKey: [name, args],
    queryFn: () => appService.command(name, args),
    retry: false,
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
