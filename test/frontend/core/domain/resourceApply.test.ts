import { describe, expect, it, vi } from "vitest";
import {
  createResourceApplyState,
  ResourceApplyBusyError,
  resourceActionKey,
} from "../../../../src-ui/core/domain/resourceApply";
import { orderedQueue } from "../../../../src-ui/core/domain/applyQueue";
import type { ResourceAction } from "../../../../src-ui/core/ipc/generated/ResourceAction";

const item = (
  canonical: string,
  hash: string | null = "mod",
): ResourceAction => ({
  entityId: "101",
  section: "card",
  canonical,
  hash,
});
function deferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

describe("跨入口资源应用", () => {
  it("同一帧跨入口防重入，null 是正在还原而不是没有锁", async () => {
    const state = createResourceApplyState();
    const gate = deferred();
    const restore = item("UT_Hero_Card_101", null);
    const request = state.run([restore], () => gate.promise);
    const key = resourceActionKey(restore);
    expect(
      Object.prototype.hasOwnProperty.call(
        state.getSnapshot().pendingTargets,
        key,
      ),
    ).toBe(true);
    expect(state.getSnapshot().pendingTargets[key]).toBe(null);
    const duplicate = vi.fn(async () => {});
    await expect(
      state.run([{ ...restore, hash: "other" }], duplicate),
    ).rejects.toBeInstanceOf(ResourceApplyBusyError);
    expect(duplicate).not.toHaveBeenCalled();
    expect(state.getSnapshot().pending).toBe(1);
    gate.resolve();
    await request;
    expect(state.getSnapshot()).toEqual({ pending: 0, pendingTargets: {} });
  });

  it("有重叠的整组操作全部拦截，不抢占无重叠的部位", async () => {
    const state = createResourceApplyState();
    const gate = deferred();
    const first = state.run([item("a")], () => gate.promise);
    const group = vi.fn(async () => {});
    await expect(
      state.run([item("b"), item("a")], group),
    ).rejects.toBeInstanceOf(ResourceApplyBusyError);
    expect(group).not.toHaveBeenCalled();
    await expect(state.run([item("b")], async () => "ok")).resolves.toBe("ok");
    expect(state.getSnapshot().pendingTargets).toEqual({ "card/a": "mod" });
    gate.resolve();
    await first;
  });

  it("不同部位共用失败后继续的顺序队列，排队期间也占位", async () => {
    const state = createResourceApplyState();
    const enqueue = orderedQueue();
    const gate = deferred();
    const seen: string[] = [];
    const first = state.run([item("a")], () =>
      enqueue(async () => {
        seen.push("a");
        await gate.promise;
        throw new Error("校验失败");
      }),
    );
    const failed = expect(first).rejects.toThrow("校验失败");
    const second = state.run([item("b")], () =>
      enqueue(async () => {
        seen.push("b");
        expect(state.getSnapshot().pendingTargets).toHaveProperty("card/b");
      }),
    );
    expect(state.getSnapshot().pending).toBe(2);
    expect(Object.keys(state.getSnapshot().pendingTargets)).toEqual([
      "card/a",
      "card/b",
    ]);
    gate.resolve();
    await failed;
    await second;
    expect(seen).toEqual(["a", "b"]);
    expect(state.getSnapshot().pending).toBe(0);
    await expect(state.run([item("a")], async () => "retry")).resolves.toBe(
      "retry",
    );
  });

  it("组件取消订阅不解除在途事务，失败后不遗留整组锁", async () => {
    const state = createResourceApplyState();
    const gate = deferred();
    const subscriber = vi.fn();
    const unsubscribe = state.subscribe(subscriber);
    const prior = state.getSnapshot();
    const first = state.run([item("a"), item("b", null)], () => gate.promise);
    const failed = expect(first).rejects.toThrow("写入失败");
    const pending = state.getSnapshot();
    expect(prior.pendingTargets).toEqual({});
    expect(Object.isFrozen(pending.pendingTargets)).toBe(true);
    unsubscribe();
    await expect(state.run([item("b")], async () => {})).rejects.toBeInstanceOf(
      ResourceApplyBusyError,
    );
    gate.reject(new Error("写入失败"));
    await failed;
    expect(subscriber).toHaveBeenCalledTimes(1);
    expect(pending.pendingTargets).toEqual({ "card/a": "mod", "card/b": null });
    expect(state.getSnapshot().pendingTargets).toEqual({});
    await expect(
      state.run([item("a"), item("b")], async () => "retry"),
    ).resolves.toBe("retry");
  });

  it("重复资源和空批次不会留下挂起状态", async () => {
    const state = createResourceApplyState();
    const commit = vi.fn(async () => {});
    await expect(state.run([], commit)).rejects.toThrow("请选择资源");
    await expect(
      state.run([item("a"), item("a", null)], commit),
    ).rejects.toThrow("重复资源");
    expect(commit).not.toHaveBeenCalled();
    expect(state.getSnapshot().pending).toBe(0);
  });
});
