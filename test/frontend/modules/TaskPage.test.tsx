// 完整页保留同一任务的操作与诊断，旧库提醒只展示真实待补齐来源。修改于 2026-11-28。
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { TaskPage } from "../../../src-ui/modules/TaskPage";
import { MigrationTaskNotice } from "../../../src-ui/modules/LegacyMigrationNotice";
import type { TaskSnapshot } from "../../../src-ui/core/ipc/generated/TaskSnapshot";
import type { MigrationStatus } from "../../../src-ui/core/ipc/generated/MigrationStatus";

vi.mock("../../../src-ui/hooks/useApp", () => ({
  useActions: () => ({ api: {}, act: vi.fn(), busy: false, notice: "" }),
}));
vi.mock("../../../src-ui/core/services/app", () => ({
  appService: { native: false, command: vi.fn() },
}));

describe("完整任务页与提醒", () => {
  it("显示真实运行阶段、进度和取消入口", () => {
    const task: TaskSnapshot = {
      id: "extract",
      title: "提取所选范围",
      kind: "aux-run",
      status: "running",
      phase: "commit",
      message: "正在写入原图",
      done: 3,
      total: 5,
      speed: null,
      revision: 7,
      canCancel: true,
      canRetry: false,
      result: null,
    };
    const html = renderToStaticMarkup(
      <TaskPage
        tasks={[task]}
        loading={false}
        error={null}
        onRefresh={() => {}}
      />,
    );
    expect(html).toContain('id="task-page-title"');
    expect(html).toContain("提取所选范围");
    expect(html).toContain("阶段：提交");
    expect(html).toContain("进度：3 / 5");
    expect(html).toContain("取消");
    expect(html).not.toContain("暂无任务");
  });

  it("只提醒仍有候选的实际来源，并保留检查入口", () => {
    const status: MigrationStatus = {
      mode: "portable",
      destination: "B:/current",
      mods: 10,
      multipleSlots: 0,
      sources: [
        { source: "B:/old-library", version: "0.3.0", mods: 40, newMods: 30 },
        { source: "B:/already-merged", version: null, mods: 4, newMods: 0 },
      ],
    };
    const html = renderToStaticMarkup(
      <MigrationTaskNotice status={status} onReview={() => {}} />,
    );
    expect(html).toContain("30 个候选可补齐");
    expect(html).toContain("B:/old-library");
    expect(html).toContain("检查旧库备选");
    expect(html).not.toContain("already-merged");
    expect(
      renderToStaticMarkup(<MigrationTaskNotice onReview={() => {}} />),
    ).toBe("");
  });
});
