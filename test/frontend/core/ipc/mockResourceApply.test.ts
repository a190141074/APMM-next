// 验证浏览器演示沿用整批校验和已提交增量，不访问游戏目录。
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ResourceRecord } from "../../../../src-ui/core/ipc/generated/ResourceRecord";
import type { ResourceAction } from "../../../../src-ui/core/ipc/generated/ResourceAction";
import type { WorkspaceDelta } from "../../../../src-ui/core/ipc/generated/WorkspaceDelta";

vi.hoisted(() => {
  Object.defineProperty(globalThis, "localStorage", {
    value: { getItem: () => null },
    configurable: true,
  });
});

import { demo, mockCall } from "../../../../src-ui/core/ipc/mock";
import { IPC } from "../../../../src-ui/core/ipc/commands";

const row = (section: string, entityId = "101"): ResourceRecord =>
  ({
    key: `${section}/same`,
    entityId,
    section,
    canonical: "same",
    applicationSlot: "same",
    activeHash: null,
    disabled: false,
    files: [{ hash: "mod", sourceName: "mod.png", path: "mod.png" }],
  }) as ResourceRecord;
const action = (section = "card", hash: string | null = "mod"): ResourceAction =>
  ({ entityId: "101", section, canonical: "same", hash });

beforeEach(() => {
  demo.revision = 10;
  demo.resources = [row("card"), row("body")];
});

describe("浏览器演示资源应用", () => {
  it("按完整身份更新并返回已提交增量，保留其他部位", async () => {
    const untouched = demo.resources[1];
    const result = await mockCall<WorkspaceDelta>(IPC.resources_apply, {
      items: [action()],
    });
    expect(result).toMatchObject({
      baseRevision: 10, revision: 11, removedKeys: [], fullRefresh: false,
    });
    expect(result.resources.map((item) => item.key)).toEqual(["card/same"]);
    expect(demo.resources[0].activeHash).toBe("mod");
    expect(demo.resources[1]).toBe(untouched);
    expect(demo.resources[1].activeHash).toBeNull();
    result.resources[0].activeHash = "outside";
    expect(demo.resources[0].activeHash).toBe("mod");
  });

  it("整组任一目标无效则不修改展示或修订号", async () => {
    const before = structuredClone(demo.resources);
    await expect(mockCall(IPC.resources_apply, {
      items: [action(), action("missing")],
    })).rejects.toThrow("不支持的应用槽位");
    expect(demo.resources).toEqual(before);
    expect(demo.revision).toBe(10);
    await expect(mockCall(IPC.resources_apply, { items: [] })).rejects.toThrow("请选择资源");
    await expect(mockCall(IPC.resources_apply, { items: [action("card", "absent")] })).rejects.toThrow("所选 Mod 不存在");
  });

  it("禁用资源拒绝直接应用，明确还原会清除禁用状态", async () => {
    demo.resources[0].disabled = true;
    await expect(mockCall(IPC.resources_apply, { items: [action()] })).rejects.toThrow("请先启用被禁用的资源");
    const result = await mockCall<WorkspaceDelta>(IPC.resources_apply, {
      items: [action("card", null)],
    });
    expect(result.resources[0]).toMatchObject({ activeHash: null, disabled: false });
    expect(demo.revision).toBe(11);
  });
});
