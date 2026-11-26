import { useState } from "react";
import { ASSET_TOOL_SCOPE_KEY, ASSET_TOOL_SCOPES } from "./AssetToolPage";
import { ThemedSelect } from "../../shared/ThemedSelect";
import { assetDefaultCategory } from "../../core/domain/assetWorkbench";

function storedScope() {
  const current =
    assetDefaultCategory(localStorage.getItem(ASSET_TOOL_SCOPE_KEY)) || "all";
  return ASSET_TOOL_SCOPES.some(([value]) => value === current)
    ? current!
    : "all";
}

/** 本机保存工作台的默认分类，不触发扫描或提取；修改于 2026-11-27。 */
export function AssetToolSettingsPanel() {
  const [scope, setScope] = useState(storedScope);
  return (
    <section className="settings-card">
      <h2>APMM 资产工具</h2>
      <label className="field">
        默认进入分类
        <ThemedSelect
          label="默认进入分类"
          value={scope}
          options={ASSET_TOOL_SCOPES.map(([value, label]) => ({
            value,
            label,
          }))}
          onValueChange={(next) => {
            if (!ASSET_TOOL_SCOPES.some(([value]) => value === next)) return;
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
