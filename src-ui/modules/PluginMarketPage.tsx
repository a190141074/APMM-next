import { useState } from "react";
import { RefreshCw, Store } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { PLUGIN_STATUS_KEYS } from "../core/services/pluginMarket";
import { useTasks } from "../hooks/useApp";
import { SegmentedTabs } from "../shared/SegmentedTabs";
import { AssetToolCard } from "./plugin-market/AssetToolCard";
import { UiPreviewPluginCard } from "./plugin-market/UiPreviewPluginCard";
import "./plugin-market/plugin-market.css";

/** 汇总独立工具与预览资源包，卡片的安装任务归全局任务中心所有。 */
export function PluginMarketPage({
  onOpenPreview,
}: {
  onOpenPreview: () => void;
}) {
  const [category, setCategory] = useState("all");
  const [refreshing, setRefreshing] = useState(false);
  const client = useQueryClient();
  const tasks = useTasks();
  const refresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all(
        PLUGIN_STATUS_KEYS.map((key) =>
          client.invalidateQueries({ queryKey: [key] }),
        ),
      );
    } finally {
      setRefreshing(false);
    }
  };
  return (
    <div className="plugin-market-page">
      <div className="page-heading">
        <div>
          <div className="eyebrow">PLUGIN MARKET</div>
          <h1>
            <Store size={26} /> 插件市场
          </h1>
          <p>按需要安装资源处理工具和预览资源包，任务在后台继续。</p>
        </div>
        <button
          className="button subtle"
          disabled={refreshing}
          onClick={() => void refresh()}
        >
          <RefreshCw size={16} />
          刷新状态
        </button>
      </div>
      <SegmentedTabs
        label="插件分类"
        variant="underline"
        value={category}
        onChange={setCategory}
        options={[
          { value: "all", label: "全部插件", detail: "2" },
          { value: "tools", label: "资源处理" },
          { value: "preview", label: "界面预览" },
        ]}
      />
      <section aria-label="可选插件" className="plugin-market-grid">
        {(category === "all" || category === "tools") && (
          <AssetToolCard tasks={tasks.data || []} />
        )}
        {(category === "all" || category === "preview") && (
          <UiPreviewPluginCard
            tasks={tasks.data || []}
            onOpenPreview={onOpenPreview}
          />
        )}
      </section>
      <p className="muted">
        安装与更新进度可在右上角任务进程查看。卸载插件不会删除资源库。
      </p>
    </div>
  );
}
