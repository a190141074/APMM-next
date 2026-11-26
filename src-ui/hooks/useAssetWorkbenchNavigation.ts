// 协调资产工具与资源页的双向定位，不持有第二份资源状态。修改日期：2026-11-26。
import { useEffect, type Dispatch, type SetStateAction } from "react";
import type { ResourceRecord } from "../core/ipc/generated/ResourceRecord";
import type { ExtensionRoute, ExtensionSurface } from "../core/domain/extensionSurfaces";
import type { Route } from "../core/domain/resources";
import type { CosmeticBoardKey } from "../core/domain/cosmeticBoards";
import { ASSET_RESOURCE_OPEN_EVENT, ASSET_WORKBENCH_OPEN_EVENT, assetResourceDestination, parseAssetWorkbenchRequest } from "../core/domain/assetWorkbenchNavigation";

type Options = {
  surfaces: readonly ExtensionSurface[]; resources: readonly ResourceRecord[];
  setRoute: (route: Route | ExtensionRoute) => void;
  setCosmeticBoard: Dispatch<SetStateAction<CosmeticBoardKey | undefined>>;
  setFocusKey: Dispatch<SetStateAction<string | undefined>>;
  setSearches: Dispatch<SetStateAction<Record<string, string>>>;
  setNotice: (notice: string) => void;
};

/** 监听来自资源行和工作台的定位；插件未安装时引导至市场。 */
export function useAssetWorkbenchNavigation(options: Options) {
  const { surfaces, resources, setRoute, setCosmeticBoard, setFocusKey, setSearches, setNotice } = options;
  useEffect(() => {
    const open = (event: Event) => {
      if (!parseAssetWorkbenchRequest((event as CustomEvent).detail)) return;
      const surface = surfaces.find((item) => item.renderer === "asset-tool");
      setFocusKey(undefined);
      setRoute(surface?.key ?? "auxiliary");
      if (!surface) setNotice("请先安装 APMM 资产工具，再查看所选资源。");
    };
    const back = (event: Event) => {
      const request = parseAssetWorkbenchRequest((event as CustomEvent).detail);
      const target = request?.resourceKey ? assetResourceDestination(resources, request.resourceKey) : null;
      if (!target) { setNotice("此图片尚未关联到 APMM 资源槽位。"); return; }
      setSearches((previous) => ({ ...previous, [target.searchKey]: "" }));
      setCosmeticBoard(target.board);
      setFocusKey(target.focusKey);
      setRoute(target.route);
    };
    window.addEventListener(ASSET_WORKBENCH_OPEN_EVENT, open);
    window.addEventListener(ASSET_RESOURCE_OPEN_EVENT, back);
    return () => {
      window.removeEventListener(ASSET_WORKBENCH_OPEN_EVENT, open);
      window.removeEventListener(ASSET_RESOURCE_OPEN_EVENT, back);
    };
  }, [surfaces, resources, setRoute, setCosmeticBoard, setFocusKey, setSearches, setNotice]);
}
