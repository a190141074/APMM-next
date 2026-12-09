// 修改日期：2026-12-08。列表与详情共用显示控件，布局和排列各自显式选择。
import { LayoutGrid, List } from "lucide-react";
import type { ResourceLayout, ResourceListOrder } from "../core/domain/resourcePresentation";
export function ResourceViewControls({ layout, order, onLayoutChange, onOrderChange, showOrder = false }: {
  layout: ResourceLayout; order: ResourceListOrder; onLayoutChange: (layout: ResourceLayout) => void; onOrderChange: (order: ResourceListOrder) => void; showOrder?: boolean;
}) {
  return <>
    <div className="resource-view-mode" role="group" aria-label="资源布局">
      <button title="紧凑" aria-label="紧凑" aria-pressed={layout === "list"} onClick={() => onLayoutChange("list")}><List size={16} /></button>
      <button title="分组浏览" aria-label="分组浏览" aria-pressed={layout === "grid"} onClick={() => onLayoutChange("grid")}><LayoutGrid size={16} /></button>
    </div>
    {showOrder && <div className="segments" role="group" aria-label="资源排列">
      <button className={order === "skin" ? "active" : ""} aria-pressed={order === "skin"} onClick={() => onOrderChange("skin")}>按皮肤</button>
      <button className={order === "part" ? "active" : ""} aria-pressed={order === "part"} onClick={() => onOrderChange("part")}>按部位</button>
    </div>}
  </>;
}
