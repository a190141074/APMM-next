// Modified by OpenAI - 2026-12-10
// 资料检查共享查询状态，后台更新离开页面后继续，卸载只取消检查计时器。创建日期：2026-12-10。
import { useCallback, useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { WorkspaceSnapshot } from "../core/ipc/generated/WorkspaceSnapshot";
import type { ResourceIndexStatus } from "../core/ipc/generated/ResourceIndexStatus";
import {
  acceptResourceIndexStatus,
  resourceIndexCheckDelay,
} from "../core/domain/resourceIndex";
import { resourceIndexService as service } from "../core/services/resourceIndex";
import { appService } from "../core/services/app";
import { IPC } from "../core/ipc/commands";
import { activeTask } from "../core/domain/tasks";
import { useTasks } from "./useApp";

export const resourceIndexQueryKey = [IPC.resource_index_status] as const;

export function useResourceIndex(
  snapshot: WorkspaceSnapshot | undefined,
  automatic = false,
) {
  const client = useQueryClient();
  const tasks = useTasks();
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const status = useQuery({
    queryKey: resourceIndexQueryKey,
    queryFn: service.status,
    enabled: !!snapshot && appService.native,
    retry: false,
    staleTime: 30000,
    structuralSharing: (old, next) =>
      acceptResourceIndexStatus(
        old as ResourceIndexStatus | undefined,
        next as ResourceIndexStatus,
      ),
  });
  const latest = useRef({ snapshot, status: status.data });
  latest.current = { snapshot, status: status.data };
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const check = useCallback(async () => {
    setChecking(true);
    setError("");
    try {
      const result = await service.check();
      client.setQueryData<ResourceIndexStatus>(resourceIndexQueryKey, (old) =>
        acceptResourceIndexStatus(old, result),
      );
      return result;
    } catch (failure) {
      if (mounted.current)
        setError(failure instanceof Error ? failure.message : String(failure));
      throw failure;
    } finally {
      if (mounted.current) setChecking(false);
    }
  }, [client]);
  const lastAttempt = useRef(0);
  // 先读取宿主持久检查时间，再安排自动检查，避免每次启动忽略已有间隔。
  const ready = !!snapshot && status.isSuccess;
  useEffect(() => {
    if (!automatic || !ready || !appService.native) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = async () => {
      const now = Date.now() / 1000;
      const delay = resourceIndexCheckDelay(
        latest.current.snapshot?.settings,
        latest.current.status?.lastCheckedAt,
        lastAttempt.current,
        now,
      );
      if (disposed || delay === null) return;
      if (delay > 0) {
        timer = setTimeout(() => void run(), delay);
        return;
      }
      lastAttempt.current = now;
      try {
        await check();
      } catch {
        /* 自动失败保留现有资料；设置页仍可手动重试。 */
      }
      if (!disposed) void run();
    };
    void run();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [
    automatic,
    ready,
    check,
    snapshot?.settings.resourceIndexAutoCheck,
    snapshot?.settings.resourceIndexIntervalMinutes,
  ]);
  const submit = useCallback(
    async (start: () => Promise<string>) => {
      const id = await start();
      await client.invalidateQueries({ queryKey: ["tasks"] });
      return id;
    },
    [client],
  );
  return {
    ...status,
    checking,
    error: error || (status.error ? String(status.error) : ""),
    updating: (tasks.data || []).some(
      (task) => task.kind === "resource-index-update" && activeTask(task),
    ),
    check,
    update: () => {
      const update = latest.current.status?.update;
      if (!update) return Promise.reject(new Error("请先检查资源索引更新"));
      return submit(() => service.update(update));
    },
    importZip: (path: string) => submit(() => service.importZip(path)),
  };
}
