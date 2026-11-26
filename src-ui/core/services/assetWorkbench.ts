// 工作台只读查询与全局任务适配；修改于 2026-11-26。
import { appService } from "./app";
import {
  assetQuery,
  type AssetQuery,
  type AssetScope,
  type AssetCheck,
  type AssetQueryResult,
  type AssetResolvedSelection,
} from "../domain/assetWorkbench";

/** 页面卸载不取消已经提交的提取、扫描或导出任务。 */
export function createAssetWorkbenchService(api = appService) {
  return {
    query: (query: AssetQuery) =>
      api.command<AssetQueryResult>("asset_workbench_query", {
        query: assetQuery(query),
      }),
    check: () => api.command<AssetCheck>("asset_workbench_check", {}),
    scopes: (scopes?: AssetScope[]) =>
      api.command<AssetScope[]>(
        "asset_workbench_scopes",
        scopes ? { scopes } : {},
      ),
    resolve: (scopes: AssetScope[], ids: readonly string[] = []) =>
      api.command<AssetResolvedSelection>("asset_workbench_resolve", {
        scopes,
        ids: [...new Set(ids)],
      }),
    scan: () => api.task("aux-run", "扫描游戏图片", { command: "scan" }),
    extract: (ids: readonly string[], catalogFingerprint: string) =>
      api.task("aux-run", "提取所选原图", {
        command: "extract-selection",
        ids: [...new Set(ids)],
        catalogFingerprint,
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
      }),
  };
}

export const assetWorkbenchService = createAssetWorkbenchService();
