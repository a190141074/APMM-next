// Modified by OpenAI - 2026-12-10
// 页面只持有筛选与待处理选择，后台任务生命周期由宿主维护；修改于 2026-11-28。
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTasks, useWorkspace } from "../../hooks/useApp";
import { appService } from "../../core/services/app";
import { createAssetWorkbenchService } from "../../core/services/assetWorkbench";
import { resolveAssetScopePlan } from "../../core/services/assetScopePlan";
import { activeTask } from "../../core/domain/tasks";
import {
  ASSET_PAGE_SIZE,
  ASSET_TOOL_DEFAULT_SCOPE_KEY,
  addAssetSelection,
  assetCategoryOptions,
  assetDefaultCategory,
  assetNavigationQuery,
  assetScopeQueries,
  assetSelectionQueries,
  assetHasDirection,
  assetRequiresDiscovery,
  splitAssetDiscoveryQueries,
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
  const revisionKey = workspace.data?.catalog?.revision
    ? [workspace.data.catalog.revision]
    : [];
  const service = useMemo(
    () =>
      createAssetWorkbenchService(
        appService,
        workspace.data?.catalog?.revision,
      ),
    [workspace.data?.catalog?.revision],
  );
  const tasks = useTasks();
  const [query, setQueryState] = useState<AssetQuery>(() => {
    const category = assetDefaultCategory(
      localStorage.getItem(ASSET_TOOL_DEFAULT_SCOPE_KEY),
      workspace.data?.catalog?.sections,
    );
    return category ? { category } : {};
  });
  const [page, setPage] = useState(0);
  const [manualIds, setManualIds] = useState<string[]>([]);
  const [ranges, setRanges] = useState<AssetScope[]>([]);
  const [rangeIds, setRangeIds] = useState<string[]>([]);
  const [excludedIds, setExcludedIds] = useState<string[]>([]);
  const [focused, setFocused] = useState<AssetRecord | null>(null);
  const [previewRequests, setPreviewRequests] = useState<
    Record<string, string>
  >({});
  const [previewRevisions, setPreviewRevisions] = useState<
    Record<string, number>
  >({});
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
    queryKey: [...queryPrefix, "catalog", ...revisionKey, query, page],
    queryFn: () =>
      service.query({
        ...query,
        offset: page * ASSET_PAGE_SIZE,
        limit: ASSET_PAGE_SIZE,
      }),
    enabled: appService.native,
    // 翻页保留旧结果，公共目录切换时不能把旧目录结果显示成新资料。
    placeholderData: (old, previous) =>
      workspace.data?.catalog?.revision &&
      previous?.queryKey[2] !== workspace.data.catalog.revision
        ? undefined
        : old,
    refetchOnWindowFocus: false,
  });
  const check = useQuery({
    queryKey: [...queryPrefix, "check", ...revisionKey],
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
    queryKey: [
      ...queryPrefix,
      "focus",
      ...revisionKey,
      focused?.id,
      catalog.data?.scannedAt,
    ],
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
  const scopedSupported = !!check.data?.scopedExtraction && supported;
  const scopeQueries = splitAssetDiscoveryQueries(
    assetSelectionQueries(query, ranges, manualIds),
    workspace.data?.catalog?.sections,
  );
  const hasDirection = scopeQueries.every(assetHasDirection);
  const requiresDiscovery = assetRequiresDiscovery(
    scopeQueries,
    workspace.data?.catalog?.sections,
  );
  const discoveryHint =
    "界面与未分类图片需显式扫描全部图片（较慢）以发现素材；已有清单可直接提取。";
  const scopeStatusSupported = scopeQueries.every(
    (value) =>
      assetRequiresDiscovery([value], workspace.data?.catalog?.sections) ||
      !value.status ||
      value.status === "all",
  );
  const scopeIssue = !scopeStatusSupported
    ? "请先用全部状态加载范围，再按状态选择具体图片。"
    : requiresDiscovery
      ? discoveryHint
      : "";
  const canPrepare =
    canRun &&
    scopedSupported &&
    hasDirection &&
    scopeStatusSupported &&
    !requiresDiscovery;
  const canExtract =
    canPrepare ||
    (canRun &&
      hasDirection &&
      ((!!data.scannedAt &&
        (!scopedSupported || (requiresDiscovery && scopeStatusSupported))) ||
        (!ranges.length && !!manualIds.length)));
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
    const finished = assetTasks.filter(
      (task) => !activeTask(task) && previewRequests[task.id],
    );
    if (!finished.length) return;
    // 显式校验可能复用同一 SHA；只在对应任务完成后重载，普通查询刷新不解码原图。
    setPreviewRevisions((old) => {
      const next = { ...old };
      for (const task of finished) {
        if (task.status !== "completed") continue;
        const resourceId = previewRequests[task.id];
        next[resourceId] = (next[resourceId] || 0) + 1;
      }
      return next;
    });
    setPreviewRequests((old) => {
      const next = { ...old };
      for (const task of finished) delete next[task.id];
      return next;
    });
  }, [assetTasks, previewRequests]);

  useEffect(() => {
    const revision = ++requestRevision.current;
    if (!ranges.length || !appService.native || !data.scannedAt) {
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
  }, [
    ranges,
    data.catalogFingerprint,
    data.scannedAt,
    finishedVersion,
    workspace.data?.catalog?.revision,
  ]);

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
    else {
      // 移除范围后重新手选，必须同时解除该图片遗留的范围排除。
      const wasSelected = selected.includes(id);
      setExcludedIds((old) => old.filter((excluded) => excluded !== id));
      setManualIds((old) =>
        wasSelected
          ? old.filter((manual) => manual !== id)
          : addAssetSelection(old, [id]),
      );
    }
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
    const chosenRanges =
      ranges.length || manualIds.length
        ? ranges
        : [savedAssetScope("当前范围", query, "current")];
    const result = await service.resolve(chosenRanges, manualIds);
    const ids = result.ids.filter((id) => !excludedIds.includes(id));
    if (!ids.length)
      throw new Error(
        requiresDiscovery
          ? discoveryHint
          : "所选范围中没有当前版本可处理的图片，请加载范围或调整选择。",
      );
    return { ...result, ids };
  };
  const scopePlan = () => {
    if (requiresDiscovery) throw new Error(discoveryHint);
    if (!scopedSupported)
      throw new Error("当前插件不支持按范围直接加载和提取，请在插件市场升级。");
    if (!hasDirection)
      throw new Error(
        "请先选择具体分类、部位或对象；全部图片请使用明确的全量扫描入口。",
      );
    if (!scopeStatusSupported) throw new Error(scopeIssue);
    return scopeQueries;
  };
  const prepare = () =>
    run(
      () => service.prepareScope(scopePlan()),
      "所选范围加载已加入后台队列。",
    );
  const extract = () =>
    run(async () => {
      if (
        requiresDiscovery ||
        (!scopedSupported &&
          data.scannedAt &&
          (ranges.length || !manualIds.length))
      ) {
        if (!data.scannedAt) throw new Error(discoveryHint);
        if (!hasDirection) throw new Error("请先选择具体分类、部位或对象。");
        if (scopedSupported && !scopeStatusSupported)
          throw new Error(scopeIssue);
        const plan = await resolveAssetScopePlan(
          scopeQueries,
          service.resolve,
          !scopedSupported,
          workspace.data?.catalog?.sections,
        );
        if (
          scopedSupported &&
          scopeQueries.some(
            (value) =>
              !assetRequiresDiscovery(
                [value],
                workspace.data?.catalog?.sections,
              ),
          )
        )
          return service.extractScope(plan.queries, excludedIds);
        const ids = addAssetSelection(
          [],
          plan.queries.flatMap((value) => value.ids || []),
        ).filter((id) => !excludedIds.includes(id));
        if (!ids.length)
          throw new Error("所选图片已全部排除，请恢复图片或调整选择。");
        return service.extract(ids, plan.catalogFingerprint);
      }
      if (ranges.length || !manualIds.length)
        return service.extractScope(scopePlan(), excludedIds);
      const plan = await resolveSelection();
      return service.extract(plan.ids, plan.catalogFingerprint);
    }, "提取任务已加入后台队列，离开页面后继续处理。");
  const preview = (row: AssetRecord) =>
    run(async () => {
      const id = await service.extract([row.id], data.catalogFingerprint);
      setPreviewRequests((old) => ({ ...old, [id]: row.id }));
      return id;
    }, "单张原图提取已加入后台队列。");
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
    }, "范围方案已保存；加载或提取时按条件重新匹配。");
  const removeSavedScope = (id: string) =>
    run(async () => {
      const next = (scopesQuery.data || []).filter((scope) => scope.id !== id);
      client.setQueryData(
        [...queryPrefix, "scopes"],
        await service.scopes(next),
      );
    }, "范围方案已移除。");

  return {
    categories: assetCategoryOptions(workspace.data?.catalog?.sections),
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
    previewRevision: focus ? previewRevisions[focus.id] || 0 : 0,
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
    notice: notice || scopeIssue,
    supported,
    scopedSupported,
    canRun,
    canPrepare,
    canExtract,
    canAddRange: supported && assetHasDirection(query),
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
    prepare,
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
    viewAtlas: (id: string) =>
      run(async () => {
        const result = await service.query({ ids: [id], limit: 1 });
        if (!result.items.length)
          throw new Error(
            "当前清单中没有对应的来源图集，请加载包含该图集的范围。",
          );
        setFocused(result.items[0]);
      }, "已定位来源图集。"),
    viewScope: (scope: AssetScope) =>
      run(async () => {
        if (!data.scannedAt || data.coverage === "scoped") {
          addRange(scope);
          setQuery(scope.query);
          setMobilePane("results");
          return;
        }
        const result = await service.resolve([scope]);
        if (!result.ids.length)
          throw new Error("这个范围当前没有匹配的图片，请加载范围或调整方案。");
        setQuery({ ids: result.ids });
        setMobilePane("results");
      }, "已选择范围方案，可加载或提取当前组合。"),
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
