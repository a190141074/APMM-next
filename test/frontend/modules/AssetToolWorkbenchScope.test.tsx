// 空清单和混合范围保留每个方向的真实语义，不依赖先前全量扫描。修改日期：2026-11-28。
import { isValidElement, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  cells: [] as unknown[],
  cursor: 0,
  scoped: true,
  scannedAt: 0,
  task: vi.fn(async () => "scope-task"),
  command: vi.fn(),
  invalidation: vi.fn(),
}));
vi.stubGlobal("localStorage", { getItem: () => null, setItem: vi.fn() });
vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useState: (initial: unknown) => {
    const index = state.cursor++;
    if (!(index in state.cells))
      state.cells[index] = typeof initial === "function" ? initial() : initial;
    return [
      state.cells[index],
      (next: unknown) => {
        state.cells[index] =
          typeof next === "function" ? next(state.cells[index]) : next;
      },
    ];
  },
  useRef: (current: unknown) => ({ current }),
  useMemo: (read: () => unknown) => read(),
  useCallback: (callback: unknown) => callback,
  useEffect: vi.fn(),
}));
vi.mock("@tanstack/react-query", () => ({
  useQueryClient: () => ({ invalidateQueries: state.invalidation }),
  useQuery: ({ queryKey }: { queryKey: unknown[] }) => ({
    data:
      queryKey[1] === "check"
        ? { supported: true, scopedExtraction: state.scoped, needsScan: true }
        : queryKey[1] === "scopes"
          ? []
          : {
              items: [],
              total: 0,
              catalogFingerprint: "",
              scannedAt: state.scannedAt,
              sourceVersion: "",
              needsScan: true,
              coverage: state.scannedAt ? "full" : "none",
              warnings: [],
              facets: { categories: [], sections: [], entities: [] },
            },
    isFetching: false,
    refetch: vi.fn(),
  }),
}));
vi.mock("../../../src-ui/core/services/app", () => ({
  appService: {
    native: true,
    task: state.task,
    command: state.command,
    chooseDirectory: vi.fn(async () => "B:/export"),
  },
}));
vi.mock("../../../src-ui/hooks/useApp", () => ({
  useWorkspace: () => ({ data: { gameDir: "B:/fixture/game" } }),
  useTasks: () => ({ data: [] }),
}));
import { useAssetToolWorkbench } from "../../../src-ui/modules/extensions/AssetToolWorkbench";
import { AssetToolFilters } from "../../../src-ui/modules/extensions/AssetToolFilters";

function renderWorkbench() {
  state.cursor = 0;
  return useAssetToolWorkbench();
}
function button(
  node: ReactNode,
  label: string,
): { disabled?: boolean } | undefined {
  if (Array.isArray(node)) {
    for (const child of node) {
      const found = button(child, label);
      if (found) return found;
    }
  }
  if (!isValidElement<{ children?: ReactNode; disabled?: boolean }>(node))
    return;
  if (
    node.type === "button" &&
    Array.isArray(node.props.children) &&
    node.props.children.includes(label)
  )
    return node.props;
  return button(node.props.children, label);
}

describe("无全量索引的范围工作台", () => {
  beforeEach(() => {
    state.cells = [];
    state.cursor = 0;
    state.scoped = true;
    state.scannedAt = 0;
    vi.clearAllMocks();
    state.command.mockReset();
  });
  it("首轮选择角色即可加载或提取该范围，空清单允许加入组合", async () => {
    let model = renderWorkbench();
    expect(model.canPrepare).toBe(false);
    model.setQuery({ category: "heroes", entityIds: ["101"] });
    model = renderWorkbench();
    expect(model.canPrepare).toBe(true);
    expect(button(AssetToolFilters({ model }), "加入清单")?.disabled).toBe(
      false,
    );
    await model.prepare();
    model = renderWorkbench();
    await model.extract();
    expect(state.task.mock.calls).toEqual([
      [
        "aux-run",
        "加载所选范围",
        {
          command: "prepare-selection",
          queries: [{ category: "heroes", entityIds: ["101"] }],
        },
      ],
      [
        "aux-run",
        "提取所选范围",
        {
          command: "extract-scope",
          queries: [{ category: "heroes", entityIds: ["101"] }],
          excludedIds: [],
        },
      ],
    ]);
    expect(state.command).not.toHaveBeenCalled();
  });
  it("未加载的多个范围组合一并提交，不解析为空ID或扩大到当前其他分类", async () => {
    let model = renderWorkbench();
    model.setQuery({ category: "heroes", entityIds: ["101"] });
    model = renderWorkbench();
    model.addCurrentRange("角色");
    model.setQuery({ category: "cards" });
    model = renderWorkbench();
    model.addCurrentRange("卡面");
    model.setQuery({ category: "chips" });
    model = renderWorkbench();
    await model.extract();
    expect(state.task).toHaveBeenCalledExactlyOnceWith(
      "aux-run",
      "提取所选范围",
      {
        command: "extract-scope",
        queries: [
          { category: "heroes", entityIds: ["101"] },
          { category: "cards" },
        ],
        excludedIds: [],
      },
    );
    expect(state.command).not.toHaveBeenCalled();
  });
  it("旧插件范围能力缺失只提示升级，不回退为全量扫描", async () => {
    state.scoped = false;
    let model = renderWorkbench();
    model.setQuery({ category: "heroes" });
    model = renderWorkbench();
    expect(model.canPrepare).toBe(false);
    await model.prepare();
    model = renderWorkbench();
    await model.extract();
    expect(state.task).not.toHaveBeenCalled();
    expect(renderWorkbench().notice).toContain("升级");
  });
  it.each(["ready", "pending"])(
    "范围按%s状态筛选时明确拒绝，不丢弃状态扩大提取",
    async (status) => {
      let model = renderWorkbench();
      model.setQuery({ category: "heroes", status });
      model = renderWorkbench();
      expect(model.canPrepare).toBe(false);
      await model.extract();
      expect(state.task).not.toHaveBeenCalled();
      expect(renderWorkbench().notice).toContain("状态");
    },
  );
  it("空方向及旧全部方案不能隐式扩大为全量请求", async () => {
    let model = renderWorkbench();
    expect(model.canPrepare).toBe(false);
    expect(model.canAddRange).toBe(false);
    model.addRange({ id: "old-all", name: "旧全部", query: {} });
    model = renderWorkbench();
    expect(model.canPrepare).toBe(false);
    await model.extract();
    expect(state.task).not.toHaveBeenCalled();
    expect(renderWorkbench().notice).toContain("具体分类");
  });
  it("已加载后精确手选图片仍使用原ID与指纹提取，不受范围能力影响", async () => {
    state.scoped = false;
    state.command.mockResolvedValueOnce({
      ids: ["one"],
      catalogFingerprint: "catalog-a",
    });
    let model = renderWorkbench();
    model.toggle("one");
    model = renderWorkbench();
    expect(model.canExtract).toBe(true);
    await model.extract();
    expect(state.task).toHaveBeenCalledExactlyOnceWith(
      "aux-run",
      "提取所选原图",
      {
        command: "extract-selection",
        ids: ["one"],
        catalogFingerprint: "catalog-a",
      },
    );
  });
  it("精确手选导出保留目标目录与来源图集选项，不改成范围提取", async () => {
    state.scoped = false;
    state.command.mockResolvedValueOnce({
      ids: ["one"],
      catalogFingerprint: "catalog-a",
    });
    let model = renderWorkbench();
    model.toggle("one");
    model = renderWorkbench();
    await model.exportSelected(true);
    expect(state.task).toHaveBeenCalledExactlyOnceWith(
      "aux-export",
      "导出所选原图",
      {
        ids: ["one"],
        catalogFingerprint: "catalog-a",
        destination: "B:/export",
        includeAtlases: true,
      },
    );
  });
  it.each([
    { categories: ["ui"], add: true },
    { categories: ["unclassified"], add: false },
  ])(
    "已有全量清单的$categories范围沿用精确ID提取，不退化到具名纹理入口",
    async ({ categories, add }) => {
      state.scannedAt = 100;
      state.command.mockResolvedValueOnce({
        ids: ["fgui-sprite"],
        catalogFingerprint: "catalog-ui",
      });
      let model = renderWorkbench();
      for (const category of categories) {
        model.setQuery({ category });
        model = renderWorkbench();
        if (add) {
          model.addCurrentRange(category);
          model = renderWorkbench();
        }
      }
      model = renderWorkbench();
      expect(model.canPrepare).toBe(false);
      expect(model.canExtract).toBe(true);
      await model.extract();
      expect(state.task).toHaveBeenCalledExactlyOnceWith(
        "aux-run",
        "提取所选原图",
        {
          command: "extract-selection",
          ids: ["fgui-sprite"],
          catalogFingerprint: "catalog-ui",
        },
      );
    },
  );
  it.each(["ui", "unclassified"])(
    "空清单的%s范围提示显式深度扫描，不提交自动扫描或无效定向请求",
    async (category) => {
      let model = renderWorkbench();
      model.setQuery({ category });
      model = renderWorkbench();
      expect(model.canPrepare).toBe(false);
      expect(model.canExtract).toBe(false);
      await model.prepare();
      model = renderWorkbench();
      await model.extract();
      expect(state.task).not.toHaveBeenCalled();
      expect(renderWorkbench().notice).toContain("扫描");
    },
  );
  it("保存方案中的FGUI精确ID与注册方向一起保留到作用域协议，不漏掉未加载方向", async () => {
    let model = renderWorkbench();
    model.addRange({
      id: "mixed-saved",
      name: "角色与界面图片",
      query: { category: "heroes" },
      queries: [{ category: "heroes" }, { ids: ["known-fgui"] }],
    });
    model.setQuery({ category: "chips" });
    model = renderWorkbench();
    await model.extract();
    expect(state.task).toHaveBeenCalledExactlyOnceWith(
      "aux-run",
      "提取所选范围",
      {
        command: "extract-scope",
        excludedIds: [],
        queries: [{ category: "heroes" }, { ids: ["known-fgui"] }],
      },
    );
    expect(state.command).not.toHaveBeenCalled();
  });
  it("旧索引只有FGUI时逐条解析UI，未加载角色保留动态查询后一起提交", async () => {
    state.scannedAt = 100;
    state.command.mockResolvedValueOnce({
      ids: ["existing-fgui"],
      catalogFingerprint: "catalog-ui",
    });
    let model = renderWorkbench();
    model.addRange({
      id: "mixed",
      name: "未加载角色与已知界面",
      query: { category: "heroes" },
      queries: [
        { category: "heroes", entityIds: ["101"] },
        { category: "ui", search: "Window" },
      ],
    });
    model = renderWorkbench();
    await model.extract();
    expect(state.command).toHaveBeenCalledExactlyOnceWith(
      "asset_workbench_resolve",
      {
        scopes: [
          expect.objectContaining({
            query: { category: "ui", search: "Window" },
          }),
        ],
        ids: [],
      },
    );
    expect(state.task).toHaveBeenCalledExactlyOnceWith(
      "aux-run",
      "提取所选范围",
      {
        command: "extract-scope",
        excludedIds: [],
        queries: [
          { category: "heroes", entityIds: ["101"] },
          { ids: ["existing-fgui"] },
        ],
      },
    );
  });
  it("多个深度发现方向逐条检查，无匹配方向明确报错而非只提取命中部分", async () => {
    state.scannedAt = 100;
    state.command
      .mockResolvedValueOnce({
        ids: ["existing-fgui"],
        catalogFingerprint: "catalog-ui",
      })
      .mockResolvedValueOnce({ ids: [], catalogFingerprint: "catalog-ui" });
    let model = renderWorkbench();
    model.addRange({
      id: "two-discovery",
      name: "界面与未分类",
      query: { category: "ui" },
      queries: [{ category: "ui" }, { category: "unclassified" }],
    });
    model = renderWorkbench();
    await model.extract();
    expect(state.command).toHaveBeenCalledTimes(2);
    expect(state.task).not.toHaveBeenCalled();
    expect(renderWorkbench().notice).toContain("扫描");
  });
  it("混合范围的角色状态不能因UI命中而被删除并扩大提取", async () => {
    state.scannedAt = 100;
    let model = renderWorkbench();
    model.addRange({
      id: "status-mixed",
      name: "状态与界面",
      query: { category: "heroes", status: "pending" },
      queries: [{ category: "heroes", status: "pending" }, { category: "ui" }],
    });
    model = renderWorkbench();
    expect(model.canExtract).toBe(false);
    await model.extract();
    expect(state.task).not.toHaveBeenCalled();
    expect(renderWorkbench().notice).toContain("状态");
  });
  it("旧插件混合范围逐条匹配已有图片后仍使用原精确提取协议", async () => {
    state.scoped = false;
    state.scannedAt = 100;
    state.command
      .mockResolvedValueOnce({
        ids: ["old-hero"],
        catalogFingerprint: "catalog-old",
      })
      .mockResolvedValueOnce({
        ids: ["old-fgui"],
        catalogFingerprint: "catalog-old",
      });
    let model = renderWorkbench();
    model.addRange({
      id: "old-mixed",
      name: "旧混合",
      query: { category: "heroes" },
      queries: [{ category: "heroes" }, { category: "ui" }],
    });
    model = renderWorkbench();
    await model.extract();
    expect(state.task).toHaveBeenCalledExactlyOnceWith(
      "aux-run",
      "提取所选原图",
      {
        command: "extract-selection",
        ids: ["old-hero", "old-fgui"],
        catalogFingerprint: "catalog-old",
      },
    );
  });
  it("逐条解析期间索引指纹变化时不拼接两个来源的精确身份", async () => {
    state.scannedAt = 100;
    state.command
      .mockResolvedValueOnce({
        ids: ["old-fgui"],
        catalogFingerprint: "catalog-old",
      })
      .mockResolvedValueOnce({
        ids: ["new-other"],
        catalogFingerprint: "catalog-new",
      });
    let model = renderWorkbench();
    model.addRange({
      id: "changing-index",
      name: "变化中的范围",
      query: { category: "ui" },
      queries: [{ category: "ui" }, { category: "unclassified" }],
    });
    model = renderWorkbench();
    await model.extract();
    expect(state.task).not.toHaveBeenCalled();
    expect(renderWorkbench().notice).toContain("发生变化");
  });
  it.each(["ui_sprites", "ui_atlases", "texture", "unclassified"])(
    "只选%s部位时使用已有清单精确提取，不误发注册方向",
    async (section) => {
      state.scannedAt = 100;
      state.command.mockResolvedValueOnce({
        ids: ["known-ui"],
        catalogFingerprint: "catalog-ui",
      });
      let model = renderWorkbench();
      model.setQuery({ sections: [section] });
      model = renderWorkbench();
      expect(model.canPrepare).toBe(false);
      expect(model.canExtract).toBe(true);
      await model.extract();
      expect(state.task).toHaveBeenCalledExactlyOnceWith(
        "aux-run",
        "提取所选原图",
        {
          command: "extract-selection",
          ids: ["known-ui"],
          catalogFingerprint: "catalog-ui",
        },
      );
    },
  );
  it("同条查询混合注册和UI部位时拆分，保留未加载的注册条件和其他约束", async () => {
    state.scannedAt = 100;
    state.command.mockResolvedValueOnce({
      ids: ["known-ui"],
      catalogFingerprint: "catalog-ui",
    });
    let model = renderWorkbench();
    model.setQuery({
      sections: ["card", "ui_sprites"],
      entityIds: ["101"],
      search: "Portrait",
    });
    model = renderWorkbench();
    await model.extract();
    expect(state.command).toHaveBeenCalledExactlyOnceWith(
      "asset_workbench_resolve",
      {
        scopes: [
          expect.objectContaining({
            query: {
              sections: ["ui_sprites"],
              entityIds: ["101"],
              search: "Portrait",
            },
          }),
        ],
        ids: [],
      },
    );
    expect(state.task).toHaveBeenCalledExactlyOnceWith(
      "aux-run",
      "提取所选范围",
      {
        command: "extract-scope",
        excludedIds: [],
        queries: [
          { sections: ["card"], entityIds: ["101"], search: "Portrait" },
          { ids: ["known-ui"] },
        ],
      },
    );
  });
  it("旧插件已有索引的纯注册范围恢复原精确协议，仍不运行扫描", async () => {
    state.scoped = false;
    state.scannedAt = 100;
    state.command.mockResolvedValueOnce({
      ids: ["loaded-hero"],
      catalogFingerprint: "catalog-old",
    });
    let model = renderWorkbench();
    model.setQuery({ category: "heroes" });
    model = renderWorkbench();
    expect(model.canPrepare).toBe(false);
    expect(model.canExtract).toBe(true);
    await model.extract();
    expect(state.task).toHaveBeenCalledExactlyOnceWith(
      "aux-run",
      "提取所选原图",
      {
        command: "extract-selection",
        ids: ["loaded-hero"],
        catalogFingerprint: "catalog-old",
      },
    );
  });
});
