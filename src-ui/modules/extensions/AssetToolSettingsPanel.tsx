// Modified by OpenAI - 2026-12-10
import { useState } from "react";
import { ASSET_TOOL_SCOPE_KEY } from "./AssetToolPage";
import { ThemedSelect } from "../../shared/ThemedSelect";
import {
  assetDefaultCategory,
  assetCategoryOptions,
} from "../../core/domain/assetWorkbench";
import type { CatalogView } from "../../core/ipc/generated/CatalogView";

function storedScope(catalog?: CatalogView) {
  const current =
    assetDefaultCategory(
      localStorage.getItem(ASSET_TOOL_SCOPE_KEY),
      catalog?.sections,
    ) || "all";
  return current;
}

/** 本机保存工作台的默认分类，不触发扫描或提取；修改于 2026-11-27。 */
export function AssetToolSettingsPanel({ catalog }: { catalog?: CatalogView }) {
  const [scope, setScope] = useState(() => storedScope(catalog));
  const options = [
    { value: "all", label: "全部资源" },
    ...assetCategoryOptions(catalog?.sections).map(({ key, label }) => ({
      value: key,
      label,
    })),
  ];
  return (
    <section className="settings-card">
      <h2>APMM 资产工具</h2>
      <label className="field">
        默认进入分类
        <ThemedSelect
          label="默认进入分类"
          value={scope}
          options={options}
          onValueChange={(next) => {
            if (!options.some(({ value }) => value === next)) return;
            localStorage.setItem(ASSET_TOOL_SCOPE_KEY, next);
            setScope(next);
          }}
        />
      </label>
      <p className="muted">
        仅决定工作台初次打开的分类；扫描和提取由你手动发起，组合范围在工作台中保存。
      </p>
    </section>
  );
}
