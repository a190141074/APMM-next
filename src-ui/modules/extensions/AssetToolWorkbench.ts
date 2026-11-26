// 页面只持有筛选与待处理选择，后台任务生命周期由宿主维护；修改于 2026-11-26。
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTasks, useWorkspace } from "../../hooks/useApp";
import { appService } from "../../core/services/app";
import { assetWorkbenchService as service } from "../../core/services/assetWorkbench";
import { activeTask } from "../../core/domain/tasks";
import {
  ASSET_PAGE_SIZE,
  ASSET_TOOL_DEFAULT_SCOPE_KEY,
  addAssetSelection,
  assetDefaultCategory,
  assetNavigationQuery,
  assetScopeQueries,
  assetTaskErrors,
  emptyAssetResult,
  savedAssetScope,
  savedCombinedAssetScope,
  toggleAssetSelection,
  type AssetQuery,
  type AssetRecord,
  type AssetScope,
} from "../../core/domain/assetWorkbench";
import {
  ASSET_WORKBENCH_OPEN_EVENT,
  parseAssetWorkbenchRequest,
  takeAssetWorkbenchRequest,
} from "../../core/domain/assetWorkbenchNavigation";

const queryPrefix = ["asset-workbench"] as const;
const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
const newId = () =>
  globalThis.crypto?.randomUUID?.() ||
  `range-${Date.now()}-${Math.random().toString(36).slice(2)}`;

export function useAssetToolWorkbench() {
  const client = useQueryClient();
  const workspace = useWorkspace();
  const tasks = useTasks();
  const [query, setQueryState] = useState<AssetQuery>(() => {
    const category = assetDefaultCategory(
      localStorage.getItem(ASSET_TOOL_DEFAULT_SCOPE_KEY),
    );
    return category ? { category } : {};
  });
  const [page, setPage] = useState(0);
  const [manualIds, setManualIds] = useState<string[]>([]);
  const [ranges, setRanges] = useState<AssetScope[]>([]);
  const [rangeIds, setRangeIds] = useState<string[]>([]);
  const [excludedIds, setExcludedIds] = useState<string[]>([]);
  const [focused, setFocused] = useState<AssetRecord | null>(null);
  const [mobilePane, setMobilePane] = useState<
    "filters" | "results" | "preview"
  >("results");
  const [pending, setPending] = useState(false);
  const [notice, setNotice] = useState("");
  const [lastSubmittedTaskId, setLastSubmittedTaskId] = useState(() =>
    localStorage.getItem("apmm.asset-tool.last-task"),
  );
  const seen = useRef(new Set<string>());
  const requestRevision = useRef(0);
  const catalog = useQuery({
    queryKey: [...queryPrefix, "catalog", query, page],
    queryFn: () =>
      service.query({
        ...query,
        offset: page * ASSET_PAGE_SIZE,
        limit: ASSET_PAGE_SIZE,
      }),
    enabled: appService.native,
    placeholderData: (old) => old,
    refetchOnWindowFocus: false,
  });
  const check = useQuery({
    queryKey: [...queryPrefix, "check"],
    queryFn: service.check,
    enabled: appService.native,
    staleTime: 30000,
    refetchOnWindowFocus: false,
  });
  const scopesQuery = useQuery({
    queryKey: [...queryPrefix, "scopes"],
    queryFn: () => service.scopes(),
    enabled: appService.native,
    refetchOnWindowFocus: false,
  });
  const focusQuery = useQuery({
    queryKey: [...queryPrefix, "focus", focused?.id, catalog.data?.scannedAt],
    queryFn: () => service.query({ ids: [focused!.id], limit: 1 }),
    enabled: appService.native && !!focused,
    refetchOnWindowFocus: false,
  });
  const data = catalog.data || emptyAssetResult();
  const currentFocus =
    focusQuery.data?.items.find((row) => row.id === focused?.id) ||
    data.items.find((row) => row.id === focused?.id) ||
    focused;
  const focus =
    currentFocus &&
    focusQuery.isSuccess &&
    !focusQuery.data.items.some((row) => row.id === currentFocus.id)
      ? {
          ...currentFocus,
          status: "retired",
          diagnostic: "当前清单中已没有这个资源，现有图片仅作为历史原图保留。",
        }
      : currentFocus;
  const selected = useMemo(
    () =>
      addAssetSelection(manualIds, rangeIds).filter(
        (id) => !excludedIds.includes(id),
      ),
    [manualIds, rangeIds, excludedIds],
  );
  const assetTasks = (tasks.data || []).filter(
    (task) => task.kind === "aux-run" || task.kind === "aux-export",
  );
  const running =
    assetTasks.find((task) => task.status === "running") ||
    assetTasks.find(activeTask);
  const latest = assetTasks.find((task) => task.id === lastSubmittedTaskId);
  const activeCount = assetTasks.filter(activeTask).length;
  const finishedVersion = assetTasks
    .filter((task) => !activeTask(task))
    .map((task) => `${task.id}:${task.revision}`)
    .join("|");
  const supported = !!check.data?.supported && appService.native;
  const canRun = supported && !!workspace.data?.gameDir && !pending;
  const setQuery = useCallback((next: AssetQuery) => {
    setQueryState(next);
    setPage(0);
  }, []);

  useEffect(() => {
    const prefill = (event?: Event) => {
      const detail =
        takeAssetWorkbenchRequest() ||
        parseAssetWorkbenchRequest((event as CustomEvent | undefined)?.detail);
      if (detail) setQuery(assetNavigationQuery(detail));
    };
    prefill();
    window.addEventListener(ASSET_WORKBENCH_OPEN_EVENT, prefill);
    return () =>
      window.removeEventListener(ASSET_WORKBENCH_OPEN_EVENT, prefill);
  }, [setQuery]);

  useEffect(() => {
    const fresh = assetTasks.filter(
      (task) => !activeTask(task) && !seen.current.has(task.id + task.revision),
    );
    if (!fresh.length) return;
    fresh.forEach((task) => seen.current.add(task.id + task.revision));
    void client.invalidateQueries({ queryKey: queryPrefix });
  }, [assetTasks, client]);

  useEffect(() => {
    const revision = ++requestRevision.current;
    if (!ranges.length || !appService.native) {
      setRangeIds([]);
      return;
    }
    void service
      .resolve(ranges)
      .then((result) => {
        if (revision === requestRevision.current) setRangeIds(result.ids);
      })
      .catch((error) => {
        if (revision === requestRevision.current) setNotice(errorText(error));
      });
    return () => {
      requestRevision.current++;
    };
  }, [ranges, data.catalogFingerprint, data.scannedAt, finishedVersion]);

  const run = async (action: () => Promise<unknown>, message: string) => {
    setPending(true);
    setNotice("");
    try {
      const result = await action();
      if (typeof result === "string") {
        setLastSubmittedTaskId(result);
        localStorage.setItem("apmm.asset-tool.last-task", result);
      }
      if (result !== false) setNotice(message);
      void client.invalidateQueries({ queryKey: ["tasks"] });
    } catch (error) {
      setNotice(errorText(error));
    } finally {
      setPending(false);
    }
  };
  const toggle = (id: string) => {
    if (rangeIds.includes(id))
      setExcludedIds((old) => toggleAssetSelection(old, id));
    else setManualIds((old) => toggleAssetSelection(old, id));
  };
  const addRange = (scope: AssetScope) => {
    const key = JSON.stringify(assetScopeQueries(scope));
    setRanges((old) =>
      old.some(
        (item) =>
          item.id === scope.id ||
          JSON.stringify(assetScopeQueries(item)) === key,
      )
        ? old
        : [...old, scope],
    );
  };
  const clear = () => {
    setManualIds([]);
    setRanges([]);
    setRangeIds([]);
    setExcludedIds([]);
  };
  const resolveSelection = async () => {
    const result = await service.resolve(ranges, manualIds);
    const ids = result.ids.filter((id) => !excludedIds.includes(id));
    if (!ids.length)
      throw new Error("所选范围中没有当前版本可处理的图片，请扫描或调整选择。");
    return { ...result, ids };
  };
  const extract = () =>
    run(async () => {
      const plan = await resolveSelection();
      return service.extract(plan.ids, plan.catalogFingerprint);
    }, "提取任务已加入后台队列，离开页面后继续处理。");
  const preview = (row: AssetRecord) =>
    run(
      () => service.extract([row.id], data.catalogFingerprint),
      "单张原图提取已加入后台队列。",
    );
  const exportSelected = (includeAtlases: boolean) =>
    run(async () => {
      const destination = await appService.chooseDirectory(
        localStorage.getItem("apmm.asset-tool.last-export-directory") ||
          undefined,
      );
      if (typeof destination !== "string") return false;
      const plan = await resolveSelection();
      const id = await service.export(
        plan.ids,
        plan.catalogFingerprint,
        destination,
        includeAtlases,
      );
      localStorage.setItem(
        "apmm.asset-tool.last-export-directory",
        destination,
      );
      return id;
    }, "导出任务已加入后台队列；缺少的原图会先提取。");
  const saveScope = (name: string, combined = false) =>
    run(async () => {
      const queries = combined
        ? [
            ...ranges.flatMap(assetScopeQueries),
            ...(manualIds.length ? [{ ids: manualIds }] : []),
          ]
        : [query];
      if (combined && excludedIds.length)
        throw new Error("当前有临时排除的图片；请先恢复排除，再保存组合范围。");
      if (!queries.length)
        throw new Error("先把筛选范围加入清单，再保存组合方案。");
      const scope = combined
        ? savedCombinedAssetScope(name, queries, newId())
        : savedAssetScope(name, query, newId());
      const next = [...(scopesQuery.data || []), scope];
      client.setQueryData(
        [...queryPrefix, "scopes"],
        await service.scopes(next),
      );
    }, "范围方案已保存；手动扫描后按条件重新匹配。");
  const removeSavedScope = (id: string) =>
    run(async () => {
      const next = (scopesQuery.data || []).filter((scope) => scope.id !== id);
      client.setQueryData(
        [...queryPrefix, "scopes"],
        await service.scopes(next),
      );
    }, "范围方案已移除。");

  return {
    query,
    setQuery,
    page,
    setPage,
    data,
    loading: catalog.isFetching,
    check,
    scopes: scopesQuery.data || [],
    ranges,
    selected,
    focus,
    setFocus: (row: AssetRecord) => {
      setFocused(row);
      setMobilePane("preview");
    },
    mobilePane,
    setMobilePane,
    toggle,
    addRange,
    clear,
    pending,
    notice,
    supported,
    canRun,
    running,
    latest,
    activeCount,
    excludedCount: excludedIds.length,
    restoreExcluded: () => setExcludedIds([]),
    error: catalog.error || scopesQuery.error,
    addCurrentRange: (name: string) =>
      addRange(savedAssetScope(name, query, newId())),
    removeRange: (id: string) =>
      setRanges((old) => old.filter((scope) => scope.id !== id)),
    saveScope,
    removeSavedScope,
    extract,
    preview,
    exportSelected,
    scan: () =>
      run(service.scan, "扫描任务已加入后台队列；原图不会自动全量提取。"),
    refresh: () => {
      void check.refetch();
      void catalog.refetch();
    },
    cancel: (id: string) =>
      run(() => appService.cancel(id), "已请求在安全检查点取消任务。"),
    retry: (id: string) =>
      run(
        () => appService.command("task_retry", { id }),
        "重试任务已加入后台队列。",
      ),
    retryFailed: () =>
      run(async () => {
        const ids = assetTaskErrors(latest?.result).flatMap((error) =>
          error.id ? [error.id] : [],
        );
        if (!ids.length)
          throw new Error(
            "该任务没有可精确重试的图片身份，请重新选择失败图片。",
          );
        const plan = await service.resolve([], ids);
        return service.extract(plan.ids, plan.catalogFingerprint);
      }, "失败图片已单独加入重试队列。"),
    viewAtlas: (id: string) =>
      run(async () => {
        const result = await service.query({ ids: [id], limit: 1 });
        if (!result.items.length)
          throw new Error("当前清单中没有对应的来源图集，请重新扫描。");
        setFocused(result.items[0]);
      }, "已定位来源图集。"),
    viewScope: (scope: AssetScope) =>
      run(async () => {
        const result = await service.resolve([scope]);
        if (!result.ids.length)
          throw new Error("这个范围当前没有匹配的图片，请扫描或调整方案。");
        setQuery({ ids: result.ids });
        setMobilePane("results");
      }, "已展示方案当前匹配的图片。"),
    legacyRun: (command: "check" | "sync", category?: string) =>
      run(
        () =>
          appService.task(
            "aux-run",
            command === "sync" ? "提取游戏原图" : "检查游戏资源",
            { command, ...(category ? { category } : {}) },
          ),
        "兼容任务已加入后台队列。",
      ),
  };
}

export type AssetToolWorkbench = ReturnType<typeof useAssetToolWorkbench>;
