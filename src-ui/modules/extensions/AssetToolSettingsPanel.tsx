import { useState } from "react";
import { ASSET_TOOL_SCOPE_KEY, ASSET_TOOL_SCOPES } from "./AssetToolPage";
import { ThemedSelect } from "../../shared/ThemedSelect";

function storedScope() {
  const current = localStorage.getItem(ASSET_TOOL_SCOPE_KEY);
  return ASSET_TOOL_SCOPES.some(([value]) => value === current)
    ? current!
    : "all";
}

/** 本机保存资产工具的默认提取范围，不触发提取任务。 */
export function AssetToolSettingsPanel() {
  const [scope, setScope] = useState(storedScope);
  return (
    <section className="settings-card">
      <h2>APMM 资产工具</h2>
      <label className="field">
        默认提取范围
        <ThemedSelect
          label="默认提取范围"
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
      <p className="muted">此设置仅影响此设备之后新建的提取任务。</p>
    </section>
  );
}
