// Modified by OpenAI - 2026-12-10
// 公共索引的修订接收和独立检查调度。创建日期：2026-12-10。
import type { ResourceIndexStatus } from "../ipc/generated/ResourceIndexStatus";
import type { WorkspaceSettings } from "../ipc/generated/WorkspaceSettings";
import type { CatalogView } from "../ipc/generated/CatalogView";

/** 工作区已激活的修订优先于较慢的状态查询，不提示已安装或迟到的更新。 */
export function availableResourceIndexRevision(
  status: ResourceIndexStatus | undefined,
  catalog?: Pick<CatalogView, "revision" | "sequence">,
): string | null {
  if (
    !status?.availableRevision ||
    (catalog &&
      (status.sequence < catalog.sequence ||
        status.availableRevision === catalog.revision))
  )
    return null;
  return status.availableRevision;
}

/** 检查结果只更新同一修订或更高序号；旧请求不能重新显示已安装的更新。 */
export function acceptResourceIndexStatus(
  current: ResourceIndexStatus | undefined,
  next: ResourceIndexStatus,
): ResourceIndexStatus {
  return current &&
    (next.sequence < current.sequence ||
      (next.sequence === current.sequence &&
        (next.revision !== current.revision ||
          (next.lastCheckedAt || 0) < (current.lastCheckedAt || 0))))
    ? current
    : next;
}

/** 自动检查只读取资料开关与时间，失败尝试也受独立间隔约束。 */
export function resourceIndexCheckDelay(
  settings: WorkspaceSettings | undefined,
  checkedAt: number | undefined,
  lastAttempt: number,
  now: number,
): number | null {
  if (!settings || settings.resourceIndexAutoCheck === false) return null;
  const value = settings.resourceIndexIntervalMinutes;
  const minutes =
    value && Number.isInteger(value) && value >= 1 && value <= 43200
      ? value
      : 60;
  const last = Math.max(checkedAt || 0, lastAttempt);
  // 浏览器最长延时需分段，避免三十天间隔溢出后反复检查。
  return Math.min(
    2147483647,
    Math.max(0, (minutes * 60 - (now - last)) * 1000),
  );
}
