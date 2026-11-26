// 事件和命令响应共用增量规则；重复送达不刷新，版本断档才补完整快照。
import type { WorkspaceSnapshot } from "../ipc/generated/WorkspaceSnapshot";
import type { WorkspaceDelta } from "../ipc/generated/WorkspaceDelta";
import { mergeWorkspaceDelta } from "./workspace";

type WorkspaceAccess = {
  read: () => WorkspaceSnapshot | undefined;
  write: (snapshot: WorkspaceSnapshot) => void;
  refresh: () => Promise<unknown>;
};

export function createWorkspaceSync(access: WorkspaceAccess) {
  let refreshing: Promise<void> | undefined;
  const refreshOnce = (): Promise<void> => {
    if (refreshing) return refreshing;
    const request = Promise.resolve()
      .then(access.refresh)
      .then(() => undefined)
      .finally(() => {
        if (refreshing === request) refreshing = undefined;
      });
    refreshing = request;
    return request;
  };
  const merge = (delta: WorkspaceDelta) => {
    const current = access.read();
    const result = mergeWorkspaceDelta(current, delta);
    if (result.snapshot && result.snapshot !== current)
      access.write(result.snapshot);
    return result.refresh;
  };
  const accept = async (delta: WorkspaceDelta | null): Promise<void> => {
    if (delta) {
      if (!merge(delta)) return;
      await refreshOnce();
      if (!merge(delta)) return;
      // 已在途的查询可能早于提交；合并仍有断档时，再取一次提交后的快照。
      await refreshOnce();
      if (merge(delta))
        throw new Error("工作区快照版本尚未追上应用结果，请刷新后重试");
      return;
    }
    // 无增量时不知道目标版本，不能把提交前开始的查询当作本次结果。
    if (refreshing) await refreshing.catch(() => undefined);
    await refreshOnce();
  };
  return { accept };
}
