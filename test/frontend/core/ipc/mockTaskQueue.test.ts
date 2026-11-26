// 使用虚拟时钟验证浏览器队列的串行执行和取消裁决，取消不应修改模拟安装状态。
import { afterEach, describe, expect, it, vi } from "vitest";
import { IPC } from "../../../../src-ui/core/ipc/commands";
import {
  mockTasks,
  listenMockTasks,
} from "../../../../src-ui/core/ipc/mockTasks";
import { mockApx } from "../../../../src-ui/core/ipc/mockApx";
import { mockPlugins } from "../../../../src-ui/core/ipc/mockPlugins";
import type { WorkspaceSnapshot } from "../../../../src-ui/core/ipc/generated/WorkspaceSnapshot";
import type { TaskSnapshot } from "../../../../src-ui/core/ipc/generated/TaskSnapshot";
const workspace = () =>
  ({
    resources: [],
    settings: { pluginPlatform: "CN_STEAM" },
    revision: 0,
    gameDir: "预览目录",
  }) as unknown as WorkspaceSnapshot;
const submit = (data: WorkspaceSnapshot, kind: string, args = {}) =>
  mockTasks(IPC.task_execute, { kind, title: "预览任务", args }, data)
    .value as string;
const list = (data: WorkspaceSnapshot) =>
  mockTasks(IPC.tasks_list, {}, data).value as TaskSnapshot[];
afterEach(() => vi.useRealTimers());
describe("浏览器任务取消裁决", () => {
  it("不同工作区的任务事件互不串流，解除订阅后不再收到进度", async () => {
    vi.useFakeTimers();
    const first = workspace();
    const second = workspace();
    const seenFirst: string[] = [];
    const seenSecond: string[] = [];
    const offFirst = listenMockTasks((row) => seenFirst.push(row.id), first);
    const offSecond = listenMockTasks((row) => seenSecond.push(row.id), second);
    try {
      const a = submit(first, "apx-cache");
      const b = submit(second, "apx-cache");
      await vi.runAllTimersAsync();
      expect(new Set(seenFirst)).toEqual(new Set([a]));
      expect(new Set(seenSecond)).toEqual(new Set([b]));
      offFirst();
      const count = seenFirst.length;
      submit(first, "aux-install");
      await vi.runAllTimersAsync();
      expect(seenFirst).toHaveLength(count);
    } finally {
      offFirst();
      offSecond();
    }
  });
  it("只运行一个任务，排队取消不执行安装", async () => {
    vi.useFakeTimers();
    const data = workspace();
    const cache = submit(data, "apx-cache");
    const install = submit(data, "apx-install");
    await vi.advanceTimersByTimeAsync(120);
    expect(list(data).map((row) => row.status)).toEqual(["running", "queued"]);
    mockTasks(IPC.task_cancel, { id: install }, data);
    await vi.runAllTimersAsync();
    expect(list(data).find((row) => row.id === cache)?.status).toBe(
      "completed",
    );
    expect(list(data).find((row) => row.id === install)?.status).toBe(
      "cancelled",
    );
    expect(mockApx(IPC.plugin_status, {}, data).value).toMatchObject({
      cacheComplete: true,
      localPluginVersion: null,
    });
  });
  it("运行中取消不留下安装或缓存状态，后续队列仍可运行", async () => {
    vi.useFakeTimers();
    const data = workspace();
    const install = submit(data, "apx-install");
    await vi.advanceTimersByTimeAsync(300);
    mockTasks(IPC.task_cancel, { id: install }, data);
    const plugin = submit(data, "aux-install");
    await vi.runAllTimersAsync();
    expect(list(data).map((row) => row.status)).toEqual([
      "cancelled",
      "completed",
    ]);
    expect(list(data).find((row) => row.id === plugin)?.done).toBe(3);
    expect(mockApx(IPC.plugin_status, {}, data).value).toMatchObject({
      cacheComplete: false,
      localPluginVersion: null,
    });
    expect(mockPlugins(IPC.auxiliary_status, {}, data).value).toMatchObject({
      installed: true,
    });
  });
  it("进入同步提交后不再接受取消，不会出现已接受取消又完成安装", async () => {
    vi.useFakeTimers();
    const data = workspace();
    const off = listenMockTasks((row) => {
      if (row.phase === "committing")
        mockTasks(IPC.task_cancel, { id: row.id }, data);
    }, data);
    try {
      submit(data, "apx-install");
      await vi.runAllTimersAsync();
      expect(list(data)[0]).toMatchObject({
        status: "completed",
        canCancel: false,
      });
      expect(mockApx(IPC.plugin_status, {}, data).value).toMatchObject({
        localPluginVersion: "1.0.0",
      });
    } finally {
      off();
    }
  });
  it("失败任务显示失败，未知任务不能伪装成功", async () => {
    vi.useFakeTimers();
    const data = workspace();
    expect(() => submit(data, "unknown-write")).toThrow("尚未提供");
    submit(data, "ui-preview-install", { path: "D:/real.zip" });
    await vi.runAllTimersAsync();
    expect(list(data)[0]).toMatchObject({
      status: "failed",
      result: null,
      canCancel: false,
    });
    expect(mockPlugins(IPC.ui_preview_status, {}, data).value).toMatchObject({
      installed: false,
    });
  });
});
