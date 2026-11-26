import { beforeEach, describe, expect, it, vi } from "vitest";
import { createUiPreviewHost } from "../../../src-ui/modules/uiPreviewHost";

const f = vi.hoisted(() => ({ command: vi.fn(), task: vi.fn(), waitTask: vi.fn() }));
vi.mock("../../../src-ui/core/services/app", () => ({ appService: f }));

beforeEach(() => {
  f.command.mockReset();
  f.task.mockReset();
  f.waitTask.mockReset();
  f.command.mockImplementation(async (name: string) => {
    if (name === "mod_preview_catalog") return { directoryAvailable: false, candidates: [{ id: "scene-id", page: "Home", supported: true }] };
    if (name === "ui_scene_list") return { scenes: [] };
    if (name === "mod_preview_read") return { basePath: "C:/private", session: { id: "1234567890abcdef1234", scene: {}, overrides: {}, observations: [], inventory: [], snapshot: {} } };
    throw Error("unexpected command: " + name);
  });
  f.task.mockResolvedValue("task-id");
  f.waitTask.mockResolvedValue({ status: "completed", result: { status: "ok", sessionId: "1234567890abcdef1234" } });
});

describe("UI preview native host", () => {
  it("prepares a bundled page snapshot for the selected source", async () => {
    const host = createUiPreviewHost(f);
    await host.loadSession("http://apmm-preview.localhost/0123456789abcdef0123456789abcdef/viewer/index.html", "Home", { kind: "original" });
    expect(f.task).toHaveBeenCalledWith("mod-preview", "准备官方预览：Home", expect.objectContaining({ sceneId: "scene-id", source: { kind: "original" } }));
    expect(f.task.mock.calls[0][2]).not.toHaveProperty("fontDir");
    expect(f.command).toHaveBeenCalledWith("mod_preview_read", { sessionId: "1234567890abcdef1234" });
  });

  it("uses only a version-two cached scene when it exists", async () => {
    f.command.mockImplementation(async (name: string) => {
      if (name === "mod_preview_catalog") return { directoryAvailable: true, candidates: [{ id: "export-id", page: "Hero", supported: true }] };
      if (name === "ui_scene_list") return { scenes: [{ id: "cached-id", page: "Hero", modBindingsVersion: 2 }, { id: "old-id", page: "Hero", modBindingsVersion: 1 }] };
      if (name === "mod_preview_read") return { session: { id: "1234567890abcdef1234", scene: {}, overrides: {}, observations: [], inventory: [], snapshot: {} } };
      throw Error("unexpected command: " + name);
    });
    await createUiPreviewHost(f).loadSession("http://apmm-preview.localhost/0123456789abcdef0123456789abcdef/viewer/index.html", "Hero", { kind: "applied" });
    expect(f.task).toHaveBeenCalledWith("mod-preview", "准备官方预览：Hero", expect.objectContaining({ sceneId: "cached-id", needsExport: false }));
  });

  it("rejects an unavailable applied directory before starting a task", async () => {
    await expect(createUiPreviewHost(f).loadSession("http://apmm-preview.localhost/0123456789abcdef0123456789abcdef/viewer/index.html", "Home", { kind: "applied" })).rejects.toThrow("实际应用来源需要游戏目录");
    expect(f.task).not.toHaveBeenCalled();
  });
});
