import type { ExtensionManifest } from "../ipc/generated/ExtensionManifest";
import type { ExtensionPage } from "../ipc/generated/ExtensionPage";
import { canOpenUiPreview, type UiPreviewStatus } from "./uiPreview";

export type ExtensionRoute =
  `plugin:${string}:${"sidebar" | "settings"}:${string}`;
type Surface = {
  key: ExtensionRoute;
  instance: string;
  pluginId: string;
  title: string;
  icon: ExtensionPage["icon"];
};
export type ExtensionSurface = Surface &
  (
    | { renderer: "declarative"; page: ExtensionPage }
    | { renderer: "asset-tool" | "asset-tool-settings" | "ui-preview" | "crop-tool" }
  );
export type AssetToolInstall = {
  installed: boolean;
  version?: string | null;
};

function identity(
  pluginId: string,
  pageId: string,
  surface: "sidebar" | "settings",
  installedVersion: string,
  title: string,
  icon: ExtensionPage["icon"],
): Surface {
  const key: ExtensionRoute = `plugin:${pluginId}:${surface}:${pageId}`;
  return { key, instance: `${key}@${installedVersion}`, pluginId, title, icon };
}

export function isExtensionRoute(route: string): route is ExtensionRoute {
  return route.startsWith("plugin:");
}

/** 将当前安装版本的页面接入宿主；路由保持稳定，更新时重新挂载页面实例。 */
export function extensionSurfaces(
  plugins: readonly ExtensionManifest[],
  assetTool: AssetToolInstall | undefined,
  preview: UiPreviewStatus | undefined,
) {
  const sidebar: ExtensionSurface[] = [];
  const settings: ExtensionSurface[] = [];
  if (assetTool?.installed) {
    const version = assetTool.version ?? "";
    sidebar.push({
      ...identity(
        "asset-tool",
        "workspace",
        "sidebar",
        version,
        "APMM 资产工具",
        "wrench",
      ),
      renderer: "asset-tool",
    });
    settings.push({
      ...identity(
        "asset-tool",
        "settings",
        "settings",
        version,
        "资产工具",
        "wrench",
      ),
      renderer: "asset-tool-settings",
    });
  }
  if (preview && canOpenUiPreview(preview)) {
    sidebar.push({
      ...identity(
        "ui-preview",
        "preview",
        "sidebar",
        preview.entrypoint!,
        "游戏 UI 预览",
        "panels",
      ),
      renderer: "ui-preview",
    });
  }
  for (const plugin of plugins) {
    for (const [surface, pages, destination] of [
      ["sidebar", plugin.contributes.sidebar, sidebar],
      ["settings", plugin.contributes.settings, settings],
    ] as const) {
      for (const page of pages) {
        destination.push({
          ...identity(
            plugin.id,
            page.id,
            surface,
            plugin.version,
            page.title,
            page.icon,
          ),
          ...(plugin.id === "studio.apmm-crop-tool" && surface === "sidebar"
            ? { renderer: "crop-tool" as const }
            : { renderer: "declarative" as const, page }),
        });
      }
    }
  }
  return { sidebar, settings };
}
