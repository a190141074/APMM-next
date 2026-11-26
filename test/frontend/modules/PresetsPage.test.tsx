import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { WorkspaceSnapshot } from "../../../src-ui/core/ipc/generated/WorkspaceSnapshot";

const appState = vi.hoisted(() => ({ native: false }));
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
    data: undefined,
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
  });

  it("只在浏览器预览中标明操作仅在当前页面模拟", () => {
    expect(render("本地预览（应用操作仅影响本页）")).toContain(
      "浏览器预览 · 仅本页模拟",
    );
    appState.native = true;
    expect(render("D:\\APMM\\data")).not.toContain("浏览器预览 · 仅本页模拟");
  });
});
