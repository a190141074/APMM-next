// 预设确认清单只展示用户打开时捕获的预检结果，过期时禁止提交。
// Modified by OpenAI - 2026-12-10。
import type { GlobalPreset } from "../core/ipc/generated/GlobalPreset";
import type { PresetPreview } from "../core/ipc/generated/PresetPreview";
import { appService } from "../core/services/app";
import { Modal } from "../shared/Ui";

export function PresetConfirmationDialog({
  kind,
  preset,
  preview,
  stale,
  busy,
  notice,
  onClose,
  onConfirm,
}: {
  kind: "apply" | "delete";
  preset: GlobalPreset;
  preview?: PresetPreview;
  stale: boolean;
  busy: boolean;
  notice: string;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal
      open
      wide
      closeDisabled={busy}
      onClose={onClose}
      title={kind === "delete" ? "删除预设" : "应用变更清单"}
    >
      <div className="wizard-body">
        {kind === "delete" ? (
          <p>删除“{preset.name}”？</p>
        ) : (
          <>
            {!appService.native && (
              <p className="muted" role="status">
                浏览器预览仅模拟：确认只修改本页内存状态，不会触碰实际文件。
              </p>
            )}
            <p>
              {preset.scope === "local"
                ? "只修改固定范围，范围外保持现状。"
                : "恢复全局搭配。"}
              {appService.native
                ? "提交时重新校验全部文件。"
                : "浏览器预览只模拟本页状态变化，不会写入任何文件。"}
            </p>
            {stale && (
              <p role="alert">资料或预设预检已变化，请关闭清单并重新检查。</p>
            )}
            {preview?.changes
              .filter((c) => c.changed)
              .map((c) => (
                <div className="setting-row" key={c.item.canonical}>
                  <code>{c.item.canonical}</code>
                  <span>
                    {c.currentHash ? "当前 Mod" : "原版"} →{" "}
                    {c.item.hash ? c.item.displayName : "原版"}
                  </span>
                </div>
              ))}
          </>
        )}
        {notice && <p role="status">{notice}</p>}
      </div>
      <footer className="wizard-footer">
        <button
          className={`button ${kind === "delete" ? "danger" : "primary"}`}
          disabled={busy || (kind === "apply" && stale)}
          onClick={onConfirm}
        >
          {kind === "delete"
            ? "确认删除"
            : appService.native
              ? "确认整批应用"
              : "确认模拟应用"}
        </button>
      </footer>
    </Modal>
  );
}
