// Modified by OpenAI — 2026-12-09
// 验证查重审查的保护、阈值请求和清理确认，不写入实际资源库。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { Children, isValidElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { SimilarityPage } from "../../../src-ui/core/ipc/generated/SimilarityPage";
import type { SimilarityCandidate } from "../../../src-ui/core/ipc/generated/SimilarityCandidate";
import type { TaskSnapshot } from "../../../src-ui/core/ipc/generated/TaskSnapshot";
import {
  selectedForRemoval,
  similarityPage,
  prepareRemoval,
  removeReviewed,
  recentSimilarityScan,
  cleanMessage,
  cleanSummary,
  cleanTaskMessage,
} from "../../../src-ui/modules/candidate-similarity/review";
import { SimilarityReview } from "../../../src-ui/modules/candidate-similarity/SimilarityReview";
import { CandidateSimilarityDialog } from "../../../src-ui/modules/candidate-similarity/CandidateSimilarityDialog";

const lifecycle = vi.hoisted(() => ({
  stateCursor: 0,
  refCursor: 0,
  states: [] as unknown[],
  refs: [] as { current: unknown }[],
  effects: [] as (() => void | (() => void))[],
  tasks: [] as TaskSnapshot[],
  queryKeys: [] as unknown[][],
  task: vi.fn(),
  waitTask: vi.fn(),
  cancel: vi.fn(),
  command: vi.fn(),
  invalidate: vi.fn(),
}));
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => {
    const index = lifecycle.stateCursor++;
    if (!(index in lifecycle.states))
      lifecycle.states[index] =
        typeof initial === "function" ? initial() : initial;
    return [
      lifecycle.states[index],
      (next: unknown) => {
        lifecycle.states[index] =
          typeof next === "function" ? next(lifecycle.states[index]) : next;
      },
    ];
  },
  useRef: (initial: unknown) =>
    (lifecycle.refs[lifecycle.refCursor++] ||= { current: initial }),
  useEffect: (effect: () => void | (() => void)) => {
    lifecycle.effects.push(effect);
  },
}));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: lifecycle.invalidate }),
  useQuery: ({ queryKey }: { queryKey: unknown[] }) => {
    lifecycle.queryKeys.push(queryKey);
    return { data: undefined, isFetching: false, refetch: vi.fn() };
  },
}));
vi.mock("../../../src-ui/hooks/useApp", () => ({
  useTasks: () => ({ data: lifecycle.tasks }),
}));
vi.mock("../../../src-ui/core/services/app", () => ({
  call: vi.fn(),
  appService: {
    native: true,
    task: lifecycle.task,
    waitTask: lifecycle.waitTask,
    cancel: lifecycle.cancel,
    command: lifecycle.command,
  },
}));
vi.mock("../../../src-ui/core/services/taskCompletion", () => ({
  syncTaskCompletion: vi.fn(),
}));
vi.mock("../../../src-ui/shared/ThemedSelect", () => ({
  ThemedSelect: () => null,
}));

vi.mock("../../../src-ui/shared/Ui", () => ({
  AssetImage: ({ label }: { label: string }) => <img alt={label} />,
  Modal: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../../../src-ui/shared/PanZoomImage", () => ({
  PanZoomImage: ({ label }: { label: string }) => <div>{label}</div>,
}));
const candidate = (
  id: string,
  extra: Partial<SimilarityCandidate> = {},
): SimilarityCandidate => ({
  id,
  hash: id.repeat(64).slice(0, 64),
  path: `/vault/${id}.png`,
  sourceName: `${id}.png`,
  width: 320,
  height: 480,
  bytes: 2048,
  author: "画师",
  version: "1.2",
  similarity: 98,
  kind: "similar",
  protectedReasons: [],
  ...extra,
});
const page = (): SimilarityPage => ({
  scanId: "scan-1",
  totalGroups: 1,
  scanned: 4,
  cached: 3,
  skipped: [],
  groups: [
    {
      id: "group",
      slot: {
        category: "cards",
        heroId: "10001",
        sectionKey: "hand_card",
        canonical: "UT_HandCard_10001",
      },
      similarity: 98,
      candidates: [candidate("a"), candidate("b"), candidate("c")],
    },
  ],
});
const service = () => ({
  command: vi.fn().mockResolvedValue(page()),
  task: vi.fn().mockResolvedValue("clean-task"),
  waitTask: vi.fn().mockResolvedValue({
    id: "clean-task",
    status: "completed",
    result: { removedIds: ["b"], errors: [], notProcessed: [] },
  }),
});
function dialog() {
  lifecycle.stateCursor = 0;
  lifecycle.refCursor = 0;
  lifecycle.effects = [];
  return CandidateSimilarityDialog({
    category: "cards",
    label: "卡牌",
    onClose: () => {},
  });
}
function action(node: ReactNode, title: string): (() => void) | undefined {
  if (!isValidElement<{ children?: ReactNode; onClick?: () => void }>(node))
    return;
  if (node.type === "button" && renderToStaticMarkup(node).includes(title))
    return node.props.onClick;
  for (const child of Children.toArray(node.props.children)) {
    const found = action(child, title);
    if (found) return found;
  }
}
beforeEach(() => {
  lifecycle.states = [];
  lifecycle.refs = [];
  lifecycle.effects = [];
  lifecycle.tasks = [];
  lifecycle.queryKeys = [];
  vi.clearAllMocks();
  lifecycle.task.mockResolvedValue("scan-task");
  lifecycle.cancel.mockResolvedValue(undefined);
  lifecycle.waitTask.mockImplementation(() => new Promise(() => {}));
  lifecycle.invalidate.mockResolvedValue(undefined);
});

describe("候选相似查重审查", () => {
  it("清理预检无结果时展示具体失败原因，不用通用格式错误覆盖", () => {
    const task = {
      status: "failed",
      result: null,
      message: "候选刚被预设引用，请重新审查",
    } as TaskSnapshot;
    expect(cleanTaskMessage(task)).toBe("候选刚被预设引用，请重新审查");
    expect(() => cleanTaskMessage({ ...task, status: "completed" })).toThrow(
      "未返回可核对结果",
    );
  });
  it("已提交但收尾警告的候选计为回收成功，并单独展示警告", () => {
    const summary = cleanSummary({
      removedIds: ["b"],
      errors: [],
      notProcessed: [],
      warnings: [{ id: "b", reason: "回收后缓存收尾未完成" }],
    });
    expect(summary.warnings).toEqual([
      { id: "b", reason: "回收后缓存收尾未完成" },
    ]);
    const message = cleanMessage(summary);
    expect(message).toContain("已移入回收站 1 项");
    expect(message).toContain("失败 0 项");
    expect(message).toContain("收尾警告 1 项");
    expect(message).toContain("回收后缓存收尾未完成");
    expect(
      cleanSummary({ removedIds: [], errors: [], notProcessed: [] }).warnings,
    ).toEqual([]);
    expect(() =>
      cleanSummary({
        removedIds: [],
        errors: [],
        notProcessed: [],
        warnings: [null],
      }),
    ).toThrow("结果格式无效");
  });
  it("StrictMode 的关闭和重新订阅后仍能启动扫描并等待结果", async () => {
    const tree = dialog();
    const effect = lifecycle.effects[0];
    const cleanup = effect();
    if (typeof cleanup === "function") cleanup();
    effect();
    action(tree, "手动扫描")?.();
    await vi.waitFor(() =>
      expect(lifecycle.waitTask).toHaveBeenCalledWith(
        "scan-task",
        expect.any(AbortSignal),
      ),
    );
  });
  it("取消扫描会向任务中心请求真正取消，并继续等待安全终态", async () => {
    let tree = dialog();
    lifecycle.effects[0]();
    action(tree, "手动扫描")?.();
    await vi.waitFor(() => expect(lifecycle.waitTask).toHaveBeenCalled());
    tree = dialog();
    const cancel = action(tree, "取消扫描");
    expect(cancel).toBeDefined();
    cancel?.();
    await vi.waitFor(() =>
      expect(lifecycle.cancel).toHaveBeenCalledWith("scan-task"),
    );
    expect(lifecycle.waitTask.mock.calls[0][1].aborted).toBe(false);
  });
  it("扫描取消后保留已生成的部分结果并显示终态原因", async () => {
    lifecycle.waitTask.mockResolvedValue({
      id: "scan-task",
      status: "cancelled",
      message: "已取消，保留已扫描结果",
      result: { scanId: "partial-scan" },
    });
    const tree = dialog();
    lifecycle.effects[0]();
    action(tree, "手动扫描")?.();
    await vi.waitFor(() => expect(lifecycle.waitTask).toHaveBeenCalled());
    const current = dialog();
    expect(lifecycle.queryKeys.at(-1)).toEqual([
      "candidate-similarity-results",
      "partial-scan",
      95,
      0,
    ]);
    expect(renderToStaticMarkup(current)).toContain("已取消，保留已扫描结果");
  });
  it("关闭期间迟到的任务创建回复不能进入新订阅的等待", async () => {
    let resolve: ((id: string) => void) | undefined;
    lifecycle.task.mockImplementation(
      () =>
        new Promise<string>((done) => {
          resolve = done;
        }),
    );
    const tree = dialog();
    const effect = lifecycle.effects[0];
    const cleanup = effect();
    action(tree, "手动扫描")?.();
    if (typeof cleanup === "function") cleanup();
    effect();
    resolve?.("old-task");
    await Promise.resolve();
    await Promise.resolve();
    expect(lifecycle.waitTask).not.toHaveBeenCalled();
  });
  it("无效清理结果不能被显示为已成功回收", () => {
    expect(() =>
      cleanSummary({ removedIds: [1], errors: [], notProcessed: [] }),
    ).toThrow("结果格式无效");
    expect(() =>
      cleanSummary({ removedIds: [], errors: [null], notProcessed: [] }),
    ).toThrow("结果格式无效");
  });
  it("默认不勾选，受保护及参考项不能清理，同组至少保留一份", () => {
    const value = page();
    expect(selectedForRemoval(value, new Set())).toEqual([]);
    expect(() => selectedForRemoval(value, new Set(["a", "b", "c"]))).toThrow(
      "至少保留",
    );
    value.groups[0].candidates[1].protectedReasons = ["正在应用"];
    expect(() => selectedForRemoval(value, new Set(["b"]))).toThrow("正在应用");
    value.groups[0].candidates[1] = candidate("b", { kind: "reference" });
    expect(() => selectedForRemoval(value, new Set(["b"]))).toThrow("参考");
    expect(
      selectedForRemoval(value, new Set(["a"])).map((item) => item.id),
    ).toEqual(["a"]);
  });
  it("阈值变化只查询已完成扫描，不创建新的扫描任务", async () => {
    const api = service();
    await similarityPage(api, "scan-1", 95, 0);
    await similarityPage(api, "scan-1", 88, 50);
    expect(api.command.mock.calls.map(([, args]) => args)).toEqual([
      { scanId: "scan-1", threshold: 95, offset: 0, limit: 50 },
      { scanId: "scan-1", threshold: 88, offset: 50, limit: 50 },
    ]);
    expect(api.task).not.toHaveBeenCalled();
  });
  it("进入确认前刷新保护；刚被预设引用的项不能创建清理任务", async () => {
    const api = service();
    const current = page();
    current.groups[0].candidates[1].protectedReasons = ["预设引用"];
    api.command.mockResolvedValue(current);
    await expect(
      prepareRemoval(api, "scan-1", 95, 0, new Set(["b"])),
    ).rejects.toThrow("预设引用");
    expect(api.task).not.toHaveBeenCalled();
  });
  it("清理只发送确认的候选编号与当前阈值，部分失败明确列出", async () => {
    const api = service();
    const review = await prepareRemoval(api, "scan-1", 93, 0, new Set(["b"]));
    await removeReviewed(api, review);
    expect(api.task).toHaveBeenCalledWith(
      "candidate-similarity-clean",
      "相似候选移入回收站",
      { scanId: "scan-1", threshold: 93, candidateIds: ["b"] },
    );
    expect(
      cleanMessage({
        removedIds: ["b"],
        errors: [{ id: "c", reason: "文件已变化" }],
        notProcessed: ["d"],
      }),
    ).toContain("失败 1");
    expect(
      cleanMessage({
        removedIds: ["b"],
        errors: [{ id: "c", reason: "文件已变化" }],
        notProcessed: ["d"],
      }),
    ).toContain("文件已变化");
    expect(
      cleanMessage({ removedIds: [], errors: [], notProcessed: ["d"] }),
    ).toContain("未处理 1");
  });
  it("入口恢复最近的扫描任务而不是清理任务", () => {
    const tasks = [
      { id: "1", kind: "candidate-similarity-scan", result: { scanId: "old" } },
      { id: "3", kind: "candidate-similarity-clean" },
      { id: "2", kind: "candidate-similarity-scan", status: "running" },
    ] as TaskSnapshot[];
    expect(recentSimilarityScan(tasks)?.id).toBe("2");
  });
  it("审查展示分组、分数与完整资料，保护项禁选并提供双图比较", () => {
    const current = page();
    current.groups[0].candidates[0].protectedReasons = ["正在应用"];
    const html = renderToStaticMarkup(
      <SimilarityReview
        page={current}
        selected={new Set()}
        onToggle={() => {}}
        compareIds={["a", "b"]}
        onCompare={() => {}}
      />,
    );
    expect(html).toContain("UT_HandCard_10001");
    expect(html).toContain("98%");
    expect(html).toContain("320 × 480");
    expect(html).toContain("画师");
    expect(html).toContain("1.2");
    expect(html).toContain("正在应用");
    expect(html).toContain("disabled");
    expect(html).toContain("对比左图");
    expect(html).toContain("对比右图");
    expect(html).not.toContain('checked=""');
  });
});
