import { describe, expect, it } from "vitest";
import { mockManagement } from "../../../../src-ui/core/ipc/mockManagement";
import { IPC } from "../../../../src-ui/core/ipc/commands";
import type { WorkspaceSnapshot } from "../../../../src-ui/core/ipc/generated/WorkspaceSnapshot";
import type { ResourceRecord } from "../../../../src-ui/core/ipc/generated/ResourceRecord";
import type { GlobalPreset } from "../../../../src-ui/core/ipc/generated/GlobalPreset";
import type { PresetPreview } from "../../../../src-ui/core/ipc/generated/PresetPreview";
import { slotOfResource } from "../../../../src-ui/core/domain/resources";

function resource(canonical: string, activeHash: string): ResourceRecord {
  return {
    key: `card/${canonical}`,
    category: "heroes",
    entityId: "1",
    entityName: "示例角色",
    nameKnown: true,
    aliases: [],
    section: "card",
    sectionLabel: "卡面",
    resourceLabel: "卡面",
    variantKey: "base",
    variantLabel: "原皮",
    variantOrder: 0,
    canonical,
    groupKey: canonical,
    fullName: canonical,
    applicationSlot: canonical,
    originalUrl: null,
    originalStatus: "not-extracted",
    files: [
      { hash: activeHash, sourceName: `${canonical}.png`, path: "" },
      { hash: `${activeHash}-next`, sourceName: `${canonical}-next.png`, path: "" },
    ],
    activeHash,
    disabled: false,
  };
}

function workspace(): WorkspaceSnapshot {
  return {
    revision: 0,
    version: "0.0.0",
    dataDir: "浏览器预览（仅测试）",
    gameDir: null,
    resources: [
      resource("UT_Hero_Card_1", "hash-a"),
      resource("UT_Hero_Card_1_01", "hash-b"),
    ],
    settings: { presets: [] },
    migrated: true,
  } as unknown as WorkspaceSnapshot;
}

function call<T>(
  command: string,
  args: Record<string, any>,
  state: WorkspaceSnapshot,
) {
  const result = mockManagement(command, args, state);
  expect(result.handled).toBe(true);
  return result.value as T;
}

describe("浏览器预览的预设流程", () => {
  it("选中槽位后创建预设、展示确认清单并只在当前内存工作区应用", () => {
    const state = workspace();
    const [selected, outside] = state.resources;
    const preset = call<GlobalPreset>(
      IPC.preset_create,
      { name: "示例局部", scope: "local", selected: [slotOfResource(selected)] },
      state,
    );

    expect(preset.items.map((item) => item.canonical)).toEqual([
      selected.canonical,
    ]);
    expect(state.settings.presets).toEqual([{ id: preset.id, name: preset.name }]);

    selected.activeHash = `${selected.activeHash}-next`;
    const preview = call<PresetPreview>(
      IPC.preset_detail,
      { id: preset.id },
      state,
    );
    expect(preview.canApply).toBe(true);
    expect(preview.changes).toHaveLength(1);
    expect(preview.changes[0].changed).toBe(true);

    call(IPC.preset_apply, { id: preset.id }, state);
    expect(selected.activeHash).toBe("hash-a");
    expect(outside.activeHash).toBe("hash-b");
  });
});
