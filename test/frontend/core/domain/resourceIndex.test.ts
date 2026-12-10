// Modified by OpenAI - 2026-12-10
// 资料检查独立于软件更新，迟到结果不能回退已激活的目录。创建日期：2026-12-10。
import { expect, it } from "vitest";
import {
  acceptResourceIndexStatus,
  resourceIndexCheckDelay,
  availableResourceIndexRevision,
} from "../../../../src-ui/core/domain/resourceIndex";
import type { ResourceIndexStatus } from "../../../../src-ui/core/ipc/generated/ResourceIndexStatus";
import type { WorkspaceSettings } from "../../../../src-ui/core/ipc/generated/WorkspaceSettings";

const current = {
  revision: "b",
  sequence: 2,
  source: "local",
  resourceCount: 8,
} as ResourceIndexStatus;
it("旧检查迟到不会覆盖新目录或恢复旧更新提示", () => {
  expect(
    acceptResourceIndexStatus(current, {
      revision: "a",
      sequence: 1,
      source: "seed",
      resourceCount: 2,
      availableRevision: "b",
    }),
  ).toBe(current);
});
it("同序号的另一修订不能覆盖已经显示的目录", () => {
  expect(
    acceptResourceIndexStatus(current, { ...current, revision: "different" }),
  ).toBe(current);
});
it("新目录和同修订检查结果正常更新", () => {
  const next = { ...current, availableRevision: "c", lastCheckedAt: 600 };
  expect(acceptResourceIndexStatus(current, next)).toBe(next);
});
it("同修订旧状态读取迟到不会丢失刚发现的更新", () => {
  const checked = { ...current, lastCheckedAt: 600, availableRevision: "c" };
  expect(
    acceptResourceIndexStatus(checked, { ...current, lastCheckedAt: 500 }),
  ).toBe(checked);
});
it("软件更新关闭时资料检查仍独立按一分钟运行", () => {
  const settings = {
    updateAutoCheck: false,
    resourceIndexAutoCheck: true,
    resourceIndexIntervalMinutes: 1,
  } as unknown as WorkspaceSettings;
  expect(resourceIndexCheckDelay(settings, 600, 0, 659)).toBe(1000);
  expect(resourceIndexCheckDelay(settings, 600, 0, 660)).toBe(0);
});
it("资料检查失败仍遵守间隔，关闭开关则取消调度", () => {
  const settings = {
    resourceIndexAutoCheck: true,
    resourceIndexIntervalMinutes: 60,
  } as unknown as WorkspaceSettings;
  expect(resourceIndexCheckDelay(settings, 0, 100, 101)).toBe(3599000);
  expect(
    resourceIndexCheckDelay(
      { ...settings, resourceIndexAutoCheck: false },
      0,
      0,
      900,
    ),
  ).toBe(null);
});
it("工作区已经激活新资料时不再提示旧检查发现的更新", () => {
  expect(
    availableResourceIndexRevision(
      { ...current, availableRevision: "c" },
      { revision: "c", sequence: 3 },
    ),
  ).toBe(null);
  expect(
    availableResourceIndexRevision(
      { ...current, availableRevision: "c" },
      { revision: "b", sequence: 2 },
    ),
  ).toBe("c");
});
