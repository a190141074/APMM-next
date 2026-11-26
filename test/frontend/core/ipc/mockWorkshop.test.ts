// 工坊模拟覆盖预检一致性及取消前可独立验证的整组提交语义，不调用真实 IPC。
import { describe, expect, it } from "vitest";
import { IPC } from "../../../../src-ui/core/ipc/commands";
import {
  mockWorkshop,
  commitMockWorkshopTask,
} from "../../../../src-ui/core/ipc/mockWorkshop";
import type { WorkspaceSnapshot } from "../../../../src-ui/core/ipc/generated/WorkspaceSnapshot";
import type { InstallPlan } from "../../../../src-ui/core/ipc/generated/InstallPlan";

function workspace(): WorkspaceSnapshot {
  return {
    resources: [
      {
        key: "hero/a",
        category: "heroes",
        entityId: "1",
        entityName: "角色",
        section: "hero",
        sectionLabel: "立绘",
        canonical: "a",
        activeHash: "first",
        disabled: false,
        files: [
          { hash: "first", sourceName: "一.png", path: "/__mod/one.png" },
          { hash: "second", sourceName: "二.png", path: "/__mod/two.png" },
        ],
      },
    ],
    gameDir: "预览目录",
    revision: 1,
    settings: {},
  } as WorkspaceSnapshot;
}
const preflight = (data: WorkspaceSnapshot) =>
  mockWorkshop(IPC.workshop_preflight, { id: "preview-work-1" }, data)
    .value as InstallPlan;
const request = (plan: InstallPlan, applyFiles: string[] = []) => ({
  id: plan.work.id,
  workFingerprint: plan.workFingerprint,
  localFingerprint: plan.localFingerprint,
  applyFiles,
});

describe("工坊浏览器模拟", () => {
  it("默认提供可操作的未获取、可更新与已获取示例，并只引用当前页图片", () => {
    const data = workspace();
    const listing = mockWorkshop(IPC.workshop_list, {}, data).value as any;
    expect(listing.available).toBe(true);
    expect(
      listing.works.map((row: any) => [
        row.installedVersion,
        row.updateAvailable,
      ]),
    ).toEqual([
      [null, false],
      ["1.0.0", true],
      ["1.1.0", false],
    ]);
    expect(
      mockWorkshop(
        IPC.workshop_image,
        { id: "preview-work-1", name: "sample-0-0.png" },
        data,
      ).value,
    ).toBe("/__mod/one.png");
    listing.works[0].work.title = "外部修改";
    expect(preflight(data).work.title).toContain("示例作品");
  });
  it("加入及移除只修改当前页作品状态，不删除共享资源", () => {
    const data = workspace();
    const resources = structuredClone(data.resources);
    commitMockWorkshopTask("workshop-install", request(preflight(data)), data);
    let listing = mockWorkshop(IPC.workshop_list, {}, data).value as any;
    expect(listing.works[0].installedVersion).toBe("1.1.0");
    commitMockWorkshopTask(
      "workshop-uninstall",
      { id: "preview-work-1" },
      data,
    );
    listing = mockWorkshop(IPC.workshop_list, {}, data).value as any;
    expect(listing.works[0].installedVersion).toBeNull();
    expect(data.resources).toEqual(resources);
    expect(
      (mockWorkshop(IPC.workshop_list, {}, workspace()).value as any).works[0]
        .installedVersion,
    ).toBeNull();
  });
  it("同槽多选和迟到预检拒绝整组提交，合法选择只改变模拟应用状态", () => {
    const data = workspace();
    const plan = preflight(data);
    expect(() =>
      commitMockWorkshopTask(
        "workshop-install",
        request(
          plan,
          plan.entries.map((entry) => entry.name),
        ),
        data,
      ),
    ).toThrow("同一槽位");
    expect(data.resources[0].activeHash).toBe("first");
    data.resources[0].disabled = true;
    expect(() =>
      commitMockWorkshopTask("workshop-install", request(plan), data),
    ).toThrow("状态已变化");
    data.resources[0].disabled = false;
    commitMockWorkshopTask(
      "workshop-install",
      request(preflight(data), [plan.entries[1].name]),
      data,
    );
    expect(data.resources[0].activeHash).toBe("second");
  });
});
