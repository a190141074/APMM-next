import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { TaskSnapshot } from "../../../src-ui/core/ipc/generated/TaskSnapshot";
import {
  TaskResultDetails,
  TaskStageFeedback,
} from "../../../src-ui/modules/TaskResultDetails";
vi.mock("../../../src-ui/hooks/useApp", () => ({
  useActions: () => ({
    api: {},
    act: vi.fn(),
    busy: false,
    notice: "重试任务已加入队列",
  }),
}));
vi.mock("@radix-ui/react-popover", () => ({
  Root: ({ children }: any) => children,
  Trigger: ({ children }: any) => children,
  Portal: ({ children }: any) => children,
  Content: ({ children }: any) => <div>{children}</div>,
  Close: ({ children }: any) => children,
}));
import { TaskPopover } from "../../../src-ui/modules/TaskPopover";
import { TaskPage } from "../../../src-ui/modules/TaskPage";
import { updateFeedbackFromReceipt } from "../../../src-ui/core/domain/updateFeedback";
const task = (changes: Partial<TaskSnapshot> = {}): TaskSnapshot => ({
  id: "a",
  title: "处理资源",
  kind: "images-import",
  status: "completed",
  phase: "commit",
  message: "已完成",
  done: 2,
  total: 5,
  speed: null,
  revision: 8,
  canCancel: false,
  canRetry: false,
  result: null,
  ...changes,
});
const renderPopover = (snapshots: TaskSnapshot[]) =>
  renderToStaticMarkup(
    <TaskPopover
      open
      onOpenChange={() => {}}
      tasks={snapshots}
      loading={false}
      error={null}
      onRefresh={() => {}}
    />,
  );

describe("任务反馈组件", () => {
  it("小窗与完整页优先显示运行中的真实下载，显示最近更新及折叠历史", () => {
    const download = task({
      title: "下载软件更新包",
      kind: "update-download",
      status: "running",
      phase: "download",
      done: 1048576,
      total: 2097152,
    });
    const feedback = updateFeedbackFromReceipt({
      status: "read-error",
      message: "无法读取启动事务",
    })!;
    const earlier = {
      ...updateFeedbackFromReceipt({
        status: "complete",
        version: "0.4.23",
        message: "先前回执",
      })!,
      read: true,
    };
    const panel = {
      tasks: [download],
      loading: false,
      error: null,
      onRefresh: () => {},
      updateFeedback: [feedback, earlier],
    };
    const popup = renderToStaticMarkup(
      <TaskPopover
        {...panel}
        open
        onOpenChange={() => {}}
        attentionCount={1}
      />,
    );
    const page = renderToStaticMarkup(<TaskPage {...panel} />);
    for (const html of [popup, page]) {
      expect(html.indexOf("下载软件更新包")).toBeLessThan(
        html.indexOf("更新状态读取失败"),
      );
      expect(html).toContain("1.0 MB / 2.0 MB");
      expect(html).toContain("无法读取启动事务");
      expect(html).toContain("历史更新记录（1）");
      expect(html).not.toContain("先前回执");
    }
    expect(popup).toContain('class="task-count">2');
    expect(popup).toContain("1 项进行中 · 1 项提醒");
    expect(page).toContain("共 3 项记录");
    expect(
      renderToStaticMarkup(<TaskPage {...panel} tasks={[]} />),
    ).not.toContain("暂无任务");
  });
  it("提供独立的完整任务页入口，关闭按钮仍然保留", () => {
    const html = renderToStaticMarkup(
      <TaskPopover
        open
        onOpenChange={() => {}}
        tasks={[]}
        loading={false}
        error={null}
        onRefresh={() => {}}
        {...{ onExpand: () => {} }}
      />,
    );
    expect(html).toContain('aria-label="展开任务进程"');
    expect(html).toContain('aria-label="关闭任务进程"');
  });
  it("阶段、done/total 与修订号同时显示，不补造当前文件和子进度", () => {
    const html = renderToStaticMarkup(<TaskStageFeedback task={task()} />);
    expect(html).toContain("阶段：提交");
    expect(html).toContain("进度：2 / 5");
    expect(html).toContain("修订号：8");
    expect(html).not.toContain("当前文件");
    expect(html).not.toContain("子进度");
  });
  it("总量为零与未知总量分开，非法数值不显示 NaN 或 Infinity", () => {
    expect(
      renderToStaticMarkup(
        <TaskStageFeedback task={task({ done: 0, total: 0 })} />,
      ),
    ).toContain("进度：0 / 0");
    expect(
      renderToStaticMarkup(<TaskStageFeedback task={task({ total: null })} />),
    ).toContain("进度：2 / 总量未知");
    const html = renderToStaticMarkup(
      <TaskStageFeedback task={task({ done: NaN, total: Infinity })} />,
    );
    expect(html).toContain("进度：未知 / 总量未知");
  });
  it("失败分类摘要可见，逐项清单和原始诊断在展开前不加载", () => {
    const result = [
      { file: "private-file.png", ok: false, reason: "原始错误细节" },
    ];
    const html = renderToStaticMarkup(
      <TaskResultDetails task={task({ result })} />,
    );
    expect(html).toContain("导入结果包含失败项");
    expect(html).toContain("导入失败");
    expect(html).toContain("异常与待核对项（1）");
    expect(html).toContain("原始结果诊断");
    expect(html).not.toContain("<pre>");
    expect(html).not.toContain("private-file.png");
  });
  it("未知 false 结果仍提供可折叠诊断，运行中的结果不当成终态", () => {
    expect(
      renderToStaticMarkup(
        <TaskResultDetails task={task({ kind: "future", result: false })} />,
      ),
    ).toContain("展开原始结果诊断");
    expect(
      renderToStaticMarkup(
        <TaskResultDetails
          task={task({ status: "running", result: [{ ok: true }] })}
        />,
      ),
    ).toBe("");
  });
  it("小窗将 completed 的部分失败呈现为警告，保留队列、重试、取消与短反馈", () => {
    const html = renderPopover([
      task({ result: [{ ok: true }, { ok: false, reason: "失败" }] }),
      task({ id: "queued", status: "queued", canCancel: true }),
      task({ id: "retry", status: "failed", canRetry: true }),
      task({ id: "paused", status: "paused", canRetry: true }),
    ]);
    expect(html).toContain("处理结束 · 有失败");
    expect(html).toContain("排队中");
    expect(html).toContain("取消");
    expect(html).toContain("重试");
    expect(html).toContain("继续");
    expect(html).toContain("重试任务已加入队列");
    expect(html).toContain("任务已暂停");
  });
  it("有总量时仍保留阶段，未知总量进度条保持不定态并保留暂停按钮", () => {
    const html = renderPopover([
      task({
        kind: "preview",
        status: "running",
        canCancel: true,
        total: null,
        speed: 1024,
      }),
    ]);
    expect(html).toContain("阶段：提交");
    expect(html).toMatch(/<progress[^>]*><\/progress>/);
    expect(html).not.toMatch(/<progress[^>]*value=/);
    expect(html).toContain("暂停");
    expect(html).toContain("/s");
  });
});
