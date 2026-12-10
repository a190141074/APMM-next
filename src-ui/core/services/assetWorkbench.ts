// Modified by OpenAI - 2026-12-10
// 工作台只读查询与全局任务适配；修改于 2026-11-27。
import { appService } from "./app";
import { IPC } from "../ipc/commands";
import {
  assetQuery,
  savedCombinedAssetScope,
  type AssetQuery,
  type AssetScope,
  type AssetCheck,
  type AssetQueryResult,
  type AssetResolvedSelection,
} from "../domain/assetWorkbench";

/** 页面卸载不取消已经提交的提取、扫描或导出任务。 */
export function createAssetWorkbenchService(
  api = appService,
  catalogRevision?: string,
) {
  const pinned = catalogRevision ? { catalogRevision } : {};
  return {
    query: (query: AssetQuery) =>
      api.command<AssetQueryResult>(IPC.asset_workbench_query, {
        query: assetQuery(query),
        ...pinned,
      }),
    check: () => api.command<AssetCheck>(IPC.asset_workbench_check, pinned),
    scopes: (scopes?: AssetScope[]) =>
      api.command<AssetScope[]>(
        IPC.asset_workbench_scopes,
        scopes ? { scopes } : {},
      ),
    resolve: (scopes: AssetScope[], ids: readonly string[] = []) =>
      api.command<AssetResolvedSelection>(IPC.asset_workbench_resolve, {
        scopes,
        ids: [...new Set(ids)],
        ...pinned,
      }),
    scan: () =>
      api.task("aux-run", "扫描全部图片", { command: "scan", ...pinned }),
    prepareScope: (queries: AssetQuery[]) =>
      api.task("aux-run", "加载所选范围", {
        command: "prepare-selection",
        queries: savedCombinedAssetScope("", queries, "").queries,
        ...pinned,
      }),
    extractScope: (
      queries: AssetQuery[],
      excludedIds: readonly string[] = [],
    ) =>
      api.task("aux-run", "提取所选范围", {
        command: "extract-scope",
        queries: savedCombinedAssetScope("", queries, "").queries,
        excludedIds: [...new Set(excludedIds)],
        ...pinned,
      }),
    extract: (ids: readonly string[], catalogFingerprint: string) =>
      api.task("aux-run", "提取所选原图", {
        command: "extract-selection",
        ids: [...new Set(ids)],
        catalogFingerprint,
        ...pinned,
      }),
    export: (
      ids: readonly string[],
      catalogFingerprint: string,
      destination: string,
      includeAtlases = false,
    ) =>
      api.task("aux-export", "导出所选原图", {
        ids: [...new Set(ids)],
        catalogFingerprint,
        destination,
        includeAtlases,
        ...pinned,
      }),
  };
}

export const assetWorkbenchService = createAssetWorkbenchService();
