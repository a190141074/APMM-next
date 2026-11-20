import { appService } from "../core/services/app";
import { buildUiPreviewSessionPayload, type UiPreviewSource } from "../core/domain/uiPreview";

const nativeCommands = { catalog: "mod_preview_catalog", scenes: "ui_scene_list", read: "mod_preview_read" } as const;

type HostApi = Pick<typeof appService, "command" | "task" | "waitTask">;
type SceneRow = { id: string; page: string; modBindingsVersion?: number };

/** 通过宿主受控命令准备单页 Mod 快照，不把文件系统路径交给预览框架。 */
export function createUiPreviewHost(api: HostApi = appService) {
  async function loadSession(entrypoint: string, page: string, source: UiPreviewSource, viewState: Record<string, unknown> = {}, onTask: (id: string | null) => void = () => {}, signal?: AbortSignal) {
    const catalog = await api.command<{ directoryAvailable: boolean; candidates: Array<{ id: string; page: string; supported?: boolean }> }>(nativeCommands.catalog);
    if (source.kind === "applied" && !catalog.directoryAvailable) throw Error("实际应用来源需要游戏目录；可选择官方原版或临时候选。");
    const scenes = await api.command<{ scenes: SceneRow[] }>(nativeCommands.scenes);
    const cached = scenes.scenes.find(row => row.page === page && row.modBindingsVersion === 2);
    const candidate = catalog.candidates.find(row => row.page === page && row.supported !== false);
    if (!cached && !candidate) throw Error("尚未发现此官方页面：" + page);
    if (signal?.aborted) throw Error("预览已关闭");
    const id = await api.task("mod-preview", "准备官方预览：" + page, {
      sceneId: cached?.id ?? candidate?.id,
      needsExport: !cached,
      viewState,
      source,
    });
    onTask(id);
    try {
      const task = await api.waitTask(id, signal);
      if (task.status !== "completed") throw Error(task.message || "预览任务未完成");
      const result = task.result as { status?: string; sessionId?: string } | undefined;
      if (result?.status !== "ok" || !result.sessionId) throw Error("所选来源快照未完成。");
      const loaded = await api.command<{ session: Record<string, any> }>(nativeCommands.read, { sessionId: result.sessionId });
      return buildUiPreviewSessionPayload(entrypoint, { session: loaded.session });
    } finally {
      onTask(null);
    }
  }

  return { loadSession };
}
