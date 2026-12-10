// 管理契约的类型转换集中于服务，界面查询只持有 Rust 状态的展示快照。
// Modified by OpenAI - 2026-12-10。
import { appService, call } from "./app";
import { IPC } from "../ipc/commands";
import type { GlobalPreset } from "../ipc/generated/GlobalPreset";
import type { PresetItem } from "../ipc/generated/PresetItem";
import type { ResourceSlot } from "../ipc/generated/ResourceSlot";
import type { PresetPreview } from "../ipc/generated/PresetPreview";
import type { TaskSnapshot } from "../ipc/generated/TaskSnapshot";

/** 只接受创建任务的成功结果，失败或取消不能被当作已经保存。 */
export function createdPresetId(task: TaskSnapshot): string | null {
  if (task.kind !== "preset-create" || task.status !== "completed") return null;
  const result = task.result;
  return result &&
    typeof result === "object" &&
    "id" in result &&
    typeof result.id === "string" &&
    result.id.length > 0
    ? result.id
    : null;
}
/** 独立处理每个创建终态，尚未查询到的排队任务继续留在页面列表中。 */
export function pendingPresetTasks(
  ids: readonly string[],
  tasks: TaskSnapshot[],
) {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const finished = ids
    .map((id) => byId.get(id))
    .filter(
      (task): task is TaskSnapshot =>
        !!task && !["queued", "running"].includes(task.status),
    );
  const ended = new Set(finished.map((task) => task.id));
  return { remaining: ids.filter((id) => !ended.has(id)), finished };
}
export const managementService = {
  detail: (id: string, catalogRevision?: string) =>
    call<PresetPreview>(IPC.preset_detail, { id, catalogRevision }),
  create: (name: string, scope: string, selected: ResourceSlot[]) =>
    call<GlobalPreset>(IPC.preset_create, { name, scope, selected }),
  createTask: (name: string, scope: string, selected: ResourceSlot[]) =>
    appService.task("preset-create", `创建预设：${name}`, {
      name,
      scope,
      selected,
    }),
  update: (id: string, name: string, items: PresetItem[]) =>
    call<GlobalPreset>(IPC.preset_update, { id, name, items }),
  copy: (id: string) => call<GlobalPreset>(IPC.preset_copy, { id }),
  lock: (id: string, locked: boolean) =>
    call<void>(IPC.preset_lock, { id, locked }),
  remove: (id: string) => call<void>(IPC.preset_delete, { id }),
  apply: (id: string, catalogRevision?: string) =>
    call<void>(IPC.preset_apply, { id, catalogRevision }),
};
