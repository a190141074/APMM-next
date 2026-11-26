// 应用锁属于请求生命周期，跨页面共用；卸载订阅不会提前放行仍在提交的资源。
import type { ResourceAction } from "../ipc/generated/ResourceAction";

export type PendingTargets = Readonly<Record<string, string | null>>;
export type ResourceApplyState = Readonly<{
  pendingTargets: PendingTargets;
  pending: number;
}>;

export class ResourceApplyBusyError extends Error {
  constructor() {
    super("该资源正在应用，请等待当前操作完成");
    this.name = "ResourceApplyBusyError";
  }
}

// 与工作区 ResourceRecord.key 的 section/canonical 身份一致，不按候选摘要合并资源。
export const resourceActionKey = (item: ResourceAction) =>
  item.section + "/" + item.canonical;

export function createResourceApplyState() {
  let state: ResourceApplyState = Object.freeze({
    pendingTargets: Object.freeze({}),
    pending: 0,
  });
  const listeners = new Set<() => void>();
  const publish = (pendingTargets: PendingTargets, pending: number) => {
    state = Object.freeze({
      pendingTargets: Object.freeze(pendingTargets),
      pending,
    });
    for (const listener of listeners) listener();
  };
  return {
    getSnapshot: () => state,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    run: async <T>(
      items: readonly ResourceAction[],
      action: () => Promise<T>,
    ): Promise<T> => {
      if (!items.length) throw new Error("请选择资源");
      const keys = items.map(resourceActionKey);
      if (new Set(keys).size !== keys.length)
        throw new Error("同一批操作不能包含重复资源");
      if (
        keys.some((key) =>
          Object.prototype.hasOwnProperty.call(state.pendingTargets, key),
        )
      )
        throw new ResourceApplyBusyError();
      const targets = { ...state.pendingTargets };
      items.forEach((item, index) => {
        targets[keys[index]] = item.hash;
      });
      try {
        // 在第一次 await 和全局队列之前占位，拦截同一帧及不同 hook 实例的重复提交。
        publish(targets, state.pending + 1);
        return await action();
      } finally {
        const remaining = { ...state.pendingTargets };
        for (const key of keys) delete remaining[key];
        publish(remaining, state.pending - 1);
      }
    },
  };
}
