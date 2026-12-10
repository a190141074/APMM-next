// Modified by OpenAI - 2026-12-10。确认框过期时保留原清单并阻止提交。
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { WorkspaceSnapshot } from "../../../src-ui/core/ipc/generated/WorkspaceSnapshot";

const appState = vi.hoisted(() => ({
  native: false,
  controlled: false,
  cursor: 0,
  states: [] as unknown[],
  preview: undefined as unknown,
}));
vi.mock("react", async (load) => {
  const actual = await load<typeof import("react")>();
  return {
    ...actual,
    useState: (initial: unknown) =>
      appState.controlled
        ? [appState.states[appState.cursor++], () => {}]
        : actual.useState(initial),
  };
});
vi.mock("../../../src-ui/shared/Ui", () => ({
  Modal: ({ children }: { children: unknown }) => children,
  AssetImage: () => null,
}));
vi.mock("../../../src-ui/core/services/app", () => ({
  appService: {
    get native() {
      return appState.native;
    },
  },
}));

vi.mock("../../../src-ui/hooks/useApp", () => ({
  useActions: () => ({ act: async () => undefined, busy: false, notice: "" }),
  useTasks: () => ({ data: [] }),
}));
vi.mock("../../../src-ui/hooks/useManagement", () => ({
  usePresetDetail: () => ({
    data: appState.preview,
    isPending: false,
    refetch: async () => undefined,
  }),
  usePresetService: () => ({}),
}));

import { PresetsPage } from "../../../src-ui/modules/PresetsPage";

function render(dataDir: string) {
  const snapshot = {
    dataDir,
    resources: [],
    settings: { presets: [] },
  } as unknown as WorkspaceSnapshot;
  return renderToStaticMarkup(<PresetsPage snapshot={snapshot} />);
}

describe("预设页预览状态提示", () => {
  beforeEach(() => {
    appState.native = false;
    appState.controlled = false;
    appState.cursor = 0;
    appState.preview = undefined;
  });

  it("只在浏览器预览中标明操作仅在当前页面模拟", () => {
    expect(render("本地预览（应用操作仅影响本页）")).toContain(
      "浏览器预览 · 仅本页模拟",
    );
    appState.native = true;
    expect(render("D:\\APMM\\data")).not.toContain("浏览器预览 · 仅本页模拟");
  });

  it("索引更新后确认框保留捕获清单并禁用提交", () => {
    const captured = {
      catalogRevision: "analysis-a",
      preset: {
        id: "saved-id",
        name: "搭配",
        scope: "local",
        items: [],
        locked: false,
      },
      changes: [
        {
          item: {
            canonical: "cursor_up",
            hash: "old",
            displayName: "捕获候选",
          },
          changed: true,
          currentHash: null,
          issues: [],
        },
      ],
      canApply: true,
      issues: [],
    };
    appState.controlled = true;
    appState.states = [
      [],
      "saved-id",
      false,
      null,
      "",
      "apply",
      captured,
      "analysis-a",
      false,
      30,
    ];
    appState.preview = {
      ...captured,
      catalogRevision: "analysis-b",
      changes: [
        {
          ...captured.changes[0],
          item: { ...captured.changes[0].item, displayName: "新候选" },
        },
      ],
    };
    const snapshot = {
      resources: [],
      catalog: { revision: "analysis-b" },
      settings: { presets: [captured.preset] },
    } as unknown as WorkspaceSnapshot;
    const html = renderToStaticMarkup(<PresetsPage snapshot={snapshot} />);
    expect(html).toContain("资料或预设预检已变化");
    expect(html).toMatch(/disabled=""[^>]*>确认模拟应用/);
    expect(html).toContain("捕获候选");
  });

  it("确认框提交维持同一预检时可以继续", () => {
    const captured = {
      catalogRevision: "analysis-a",
      preset: {
        id: "saved-id",
        name: "搭配",
        scope: "local",
        items: [],
        locked: false,
      },
      changes: [],
      canApply: true,
      issues: [],
    };
    appState.controlled = true;
    appState.states = [
      [],
      "saved-id",
      false,
      null,
      "",
      "apply",
      captured,
      "analysis-a",
      false,
      30,
    ];
    appState.preview = captured;
    const snapshot = {
      resources: [],
      catalog: { revision: "analysis-a" },
      settings: { presets: [captured.preset] },
    } as unknown as WorkspaceSnapshot;
    const html = renderToStaticMarkup(<PresetsPage snapshot={snapshot} />);
    expect(html).not.toContain("资料或预设预检已变化");
    expect(html).not.toMatch(/disabled=""[^>]*>确认模拟应用/);
  });
});
