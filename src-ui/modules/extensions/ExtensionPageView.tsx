import { PanelsTopLeft, Puzzle, Settings, Wrench } from "lucide-react";
import type { ExtensionIcon } from "../../core/ipc/generated/ExtensionIcon";
import type { ExtensionSurface } from "../../core/domain/extensionSurfaces";
import { ExtensionContributionPage } from "./ExtensionContributionPage";
import { AssetToolPage } from "./AssetToolPage";
import { UiPreviewPage } from "../UiPreviewPage";

const icons = {
  puzzle: Puzzle,
  panels: PanelsTopLeft,
  settings: Settings,
  wrench: Wrench,
} as const;

export function extensionIcon(icon: ExtensionIcon | null | undefined) {
  return icons[icon || "puzzle"];
}

/** 依注册表的可信类型选择宿主页面或受限清单页面。 */
export function ExtensionPageView({
  surface,
  onOpenMarket,
}: {
  surface: ExtensionSurface;
  onOpenMarket: () => void;
}) {
  if (surface.renderer === "asset-tool")
    return <AssetToolPage onOpenMarket={onOpenMarket} />;
  if (surface.renderer === "ui-preview")
    return <UiPreviewPage onOpenMarket={onOpenMarket} />;
  if (surface.renderer === "declarative")
    return (
      <ExtensionContributionPage
        pluginId={surface.pluginId}
        page={surface.page}
      />
    );
  return null;
}
