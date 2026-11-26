// 资产工作台跨页定位只传递资源身份，不改变分类、原图或 Mod 状态。修改日期：2026-11-26。
import type { ResourceRecord } from "../ipc/generated/ResourceRecord";
import { boardForResource, type CosmeticBoardKey } from "./cosmeticBoards";
import type { Route } from "./resources";

export const ASSET_WORKBENCH_OPEN_EVENT = "apmm:asset-tool-open";
export const ASSET_RESOURCE_OPEN_EVENT = "apmm:asset-resource-open";
const pendingKey = "apmm.asset-tool.navigation";
export type AssetWorkbenchRequest = {
  resourceKey?: string; category?: string; entityId?: string; section?: string;
};
let pending: AssetWorkbenchRequest | null = null;

/** 验证跨页定位参数；完整 canonical 中的后缀和编号保持不变。 */
export function parseAssetWorkbenchRequest(value: unknown): AssetWorkbenchRequest | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const result: AssetWorkbenchRequest = {};
  for (const key of ["resourceKey", "category", "entityId", "section"] as const) {
    const item = (value as Record<string, unknown>)[key];
    if (item === undefined) continue;
    if (typeof item !== "string" || !item || item.length > 512) return null;
    result[key] = item;
  }
  return Object.keys(result).length ? result : null;
}

/** 先保存定位再导航，避免目标页面尚未挂载时丢失事件。 */
export function openAssetWorkbench(request: AssetWorkbenchRequest): void {
  const valid = parseAssetWorkbenchRequest(request);
  if (!valid || typeof window === "undefined") return;
  pending = valid;
  try { window.sessionStorage.setItem(pendingKey, JSON.stringify(valid)); } catch { /* 禁用会话存储时仍可使用本次内存定位。 */ }
  window.dispatchEvent(new CustomEvent(ASSET_WORKBENCH_OPEN_EVENT, { detail: valid }));
}

/** 每个定位请求只消费一次，普通再次进入工具时不恢复旧过滤条件。 */
export function takeAssetWorkbenchRequest(): AssetWorkbenchRequest | null {
  let result = pending;
  pending = null;
  if (typeof window === "undefined") return result;
  try {
    const saved = window.sessionStorage.getItem(pendingKey);
    window.sessionStorage.removeItem(pendingKey);
    if (!result && saved) result = parseAssetWorkbenchRequest(JSON.parse(saved));
  } catch { /* 存储不可用或旧值损坏时不影响页面打开。 */ }
  return result;
}

/** 返回已知资源的显示板块；注册部位仍由原记录保存。 */
export function assetResourceDestination(rows: readonly ResourceRecord[], key: string): {
  route: Route; board?: CosmeticBoardKey; searchKey: string; focusKey: string;
} | null {
  const row = rows.find((item) => item.key === key);
  if (!row) return null;
  const board = boardForResource(row);
  if (board) return { route: "cosmetics", board: board.key, searchKey: `cosmetics:${board.key}`, focusKey: row.key };
  if (!["heroes", "monsters", "cards", "temporary"].includes(row.category)) return null;
  return { route: row.category as Route, searchKey: row.category, focusKey: row.key };
}
