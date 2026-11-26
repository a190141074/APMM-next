import { Download, LoaderCircle, Undo2 } from "lucide-react";
import type { ResourceAction } from "../core/ipc/generated/ResourceAction";
import type {
  ResourceExportItem,
  ResourceSelection,
} from "../core/domain/resourceSelection";

export function ResourceSelectionBar({
  selection,
  wholeGroups,
  onRestore,
  onExport,
  onClear,
}: {
  selection: ResourceSelection;
  wholeGroups: boolean;
  onRestore: (items: ResourceAction[]) => void;
  onExport: (items: ResourceExportItem[]) => void;
  onClear: () => void;
}) {
  if (!selection.selectedGroupCount && !selection.hiddenGroupCount) return null;
  const pending = selection.pendingGroupCount > 0;
  return (
    <div className="selectionbar" role="group" aria-label="当前结果批量操作">
      <span role="status" aria-atomic="true">
        <strong>
          当前结果已选 {selection.selectedGroupCount} /{" "}
          {selection.visibleGroupCount} 个资源组
        </strong>
        {" · "}
        {selection.resourceCount} 个资源 · {selection.fileCount} 个 Mod 文件。{" "}
        筛选隐藏的已选资源组 {selection.hiddenGroupCount} 个，不参与本次操作。
        {wholeGroups
          ? " 操作包含所选组的全部部位。"
          : " 操作仅包含当前筛选匹配的资源。"}
        {pending && (
          <> {selection.pendingGroupCount} 个资源组处理中，本次跳过整组。</>
        )}
        {selection.temporaryResourceCount > 0 && (
          <>
            {" "}
            {selection.temporaryResourceCount} 个临时资源不能还原，可导出已有
            Mod。
          </>
        )}
      </span>
      <button
        className="button"
        disabled={!selection.restoreItems.length}
        aria-busy={pending && !selection.restoreItems.length}
        onClick={() => {
          if (selection.restoreItems.length) onRestore(selection.restoreItems);
        }}
      >
        {pending ? (
          <LoaderCircle
            size={14}
            className="resource-pending-spinner"
            aria-hidden="true"
          />
        ) : (
          <Undo2 size={14} />
        )}
        还原所选（{selection.restoreItems.length} 个资源）
      </button>
      <button
        className="button"
        disabled={!selection.exportItems.length}
        onClick={() => {
          if (selection.exportItems.length) onExport(selection.exportItems);
        }}
      >
        <Download size={14} />
        导出所选 Mod（{selection.exportItems.length} 个文件）
      </button>
      <button className="text-button" onClick={onClear}>
        取消全部选择
      </button>
    </div>
  );
}
