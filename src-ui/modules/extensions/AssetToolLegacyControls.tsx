// 旧插件仍可使用原有分类提取，工作台新能力需要升级；修改于 2026-11-27。
import { useState } from "react";
import { ThemedSelect } from "../../shared/ThemedSelect";
import type { AssetToolWorkbench } from "./AssetToolWorkbench";

const legacyScopes = [
  { value: "all", label: "全部资源" },
  { value: "hero", label: "角色" },
  { value: "cards", label: "全部卡面" },
  { value: "monster", label: "怪物" },
  { value: "relic", label: "筹码" },
  { value: "lands", label: "角色地块" },
  { value: "cursor", label: "鼠标样式" },
];

export function AssetToolLegacyControls({
  model,
  connected,
  onOpenMarket,
}: {
  model: AssetToolWorkbench;
  connected: boolean;
  onOpenMarket: () => void;
}) {
  const [scope, setScope] = useState("all");
  const disabled = !connected || model.pending || !!model.running;
  return (
    <section className="asset-tool-legacy" aria-label="旧版插件兼容操作">
      <span>旧版基础操作</span>
      <ThemedSelect
        label="兼容提取范围"
        value={scope}
        onValueChange={setScope}
        options={legacyScopes}
        disabled={disabled}
      />
      <button
        className="button"
        disabled={disabled}
        onClick={() => void model.legacyRun("sync", scope)}
      >
        提取分类原图
      </button>
      <button
        className="text-button"
        disabled={disabled}
        onClick={() => void model.legacyRun("check")}
      >
        检查资源
      </button>
      <button className="text-button" onClick={onOpenMarket}>
        去插件市场升级
      </button>
    </section>
  );
}
