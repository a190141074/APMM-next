// Modified by OpenAI - 2026-12-10
// 拖入读取同一工作区目录，目录更新期间的迟到识别不能提交旧目标。创建日期：2026-12-10。
import { beforeEach, expect, it, vi } from "vitest";
import type { ResourceRecord } from "../../../src-ui/core/ipc/generated/ResourceRecord";
import type { CatalogView } from "../../../src-ui/core/ipc/generated/CatalogView";
const state = vi.hoisted(() => ({
  refs: [] as Array<{ current: unknown }>,
  cursor: 0,
  handler: undefined as undefined | ((event: unknown) => void),
  match: vi.fn(),
  import: vi.fn(async (..._args: unknown[]) => []),
  notice: vi.fn(),
}));
vi.mock("react", async (load) => ({
  ...(await load<typeof import("react")>()),
  useMemo: (read: () => unknown) => read(),
  useCallback: (callback: unknown) => callback,
  useState: (initial: unknown) => [initial, vi.fn()],
  useRef: (current: unknown) => {
    const index = state.cursor++;
    return state.refs[index] || (state.refs[index] = { current });
  },
  useEffect: vi.fn(),
}));
vi.mock("@tanstack/react-query", () => ({ useQueryClient: () => ({}) }));
vi.mock("../../../src-ui/hooks/useApp", () => ({
  useDrop: (handler: typeof state.handler) => {
    state.handler = handler;
  },
  syncTaskCompletion: vi.fn(async () => {}),
}));
vi.mock("../../../src-ui/core/services/app", () => ({
  appService: {
    native: true,
    fileIntakeBusy: false,
    beginFileIntake: () => vi.fn(),
    matchDrop: state.match,
    importDrop: state.import,
  },
}));
import { useResourceDrop } from "../../../src-ui/hooks/useResourceDrop";

const row = {
  key: "new_part/new_307",
  entityId: "307",
  canonical: "new_307",
  section: "new_part",
  category: "heroes",
  applicationSlot: "new_307",
  entityName: "新角色",
  aliases: [],
  variantKey: "base",
  originalUrl: null,
} as unknown as ResourceRecord;
const catalog = (revision: string, rejected: string[] = []): CatalogView => ({
  revision,
  sequence: revision === "a" ? 1 : 2,
  sections: [],
  matchingRules: { aliases: { 新名字: [row.key] }, overrides: {}, rejected },
});
function render(view: CatalogView) {
  state.cursor = 0;
  useResourceDrop({
    resources: [row],
    catalog: view,
    route: "heroes",
    blocked: false,
    notice: state.notice,
    onUnknown: vi.fn(),
    onPackages: vi.fn(),
    onPluginArchives: vi.fn(),
  });
}
async function flush() {
  for (let count = 0; count < 6; count++) await Promise.resolve();
}
beforeEach(() => {
  state.refs = [];
  state.cursor = 0;
  vi.clearAllMocks();
  vi.stubGlobal("document", { querySelector: () => null });
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
});

it("目录变化期间迟到的识别不能提交旧修订的归属", async () => {
  let release!: (value: unknown) => void;
  state.match.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  render(catalog("a"));
  state.handler!({ type: "drop", paths: ["新名字.png"] });
  render(catalog("b"));
  release([{ path: "新名字.png", target: null }]);
  await flush();
  expect(state.import).not.toHaveBeenCalled();
  expect(state.notice).toHaveBeenCalledWith(
    "资源索引已更新，请重新拖入以识别归属",
  );
});

it("缺少原图的新角色用同一快照别名匹配并提交目录修订", async () => {
  state.match.mockResolvedValueOnce([{ path: "新名字.png", target: null }]);
  render(catalog("b"));
  state.handler!({ type: "drop", paths: ["新名字.png"] });
  await flush();
  expect(state.match).toHaveBeenCalledWith(["新名字.png"], "b");
  expect(state.import.mock.calls[0][1]).toEqual({
    "新名字.png": {
      heroId: "307",
      sectionKey: "new_part",
      canonical: "new_307",
      catalogRevision: "b",
    },
  });
  expect(state.import.mock.calls[0][4]).toMatchObject({ catalogRevision: "b" });
});

it("新修订拒绝的名字不能通过旧规则自动提交", async () => {
  state.match.mockResolvedValueOnce([{ path: "新名字.png", target: null }]);
  render(catalog("b", ["新名字"]));
  state.handler!({ type: "drop", paths: ["新名字.png"] });
  await flush();
  expect(state.import).not.toHaveBeenCalled();
  expect(state.notice.mock.calls.flat().join(" ")).toContain(
    "维护规则拒绝自动匹配",
  );
});
