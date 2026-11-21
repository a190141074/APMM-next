import { IPC } from "../core/ipc/commands";
import {
  extensionSurfaces,
  type AssetToolInstall,
} from "../core/domain/extensionSurfaces";
import type { UiPreviewStatus } from "../core/domain/uiPreview";
import { useExtensions } from "./useExtensions";
import { useBackend } from "./useApp";
import { useMemo } from "react";

/** 复用安装状态查询，使市场、侧栏和设置同步响应同一个版本变更。 */
export function useExtensionSurfaces() {
  const extensions = useExtensions();
  const assetTool = useBackend<AssetToolInstall>(IPC.auxiliary_status);
  const preview = useBackend<UiPreviewStatus>(IPC.ui_preview_status);
  return useMemo(
    () =>
      extensionSurfaces(
        extensions.isError ? [] : (extensions.data ?? []),
        assetTool.isError ? undefined : assetTool.data,
        preview.isError ? undefined : preview.data,
      ),
    [
      extensions.data,
      extensions.isError,
      assetTool.data,
      assetTool.isError,
      preview.data,
      preview.isError,
    ],
  );
}
