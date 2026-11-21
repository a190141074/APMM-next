import { Store } from "lucide-react";

export function DebugPage({ onOpenMarket }: { onOpenMarket: () => void }) {
  return (
    <div className="page-heading">
      <div>
        <div className="eyebrow">COMPATIBILITY</div>
        <h1>调试入口已迁移</h1>
        <p>
          已安装的游戏 UI 预览可从侧栏“游戏 UI 预览”打开；插件管理位于插件市场。
        </p>
      </div>
      <button className="button" onClick={onOpenMarket}>
        <Store size={16} /> 插件市场
      </button>
    </div>
  );
}
