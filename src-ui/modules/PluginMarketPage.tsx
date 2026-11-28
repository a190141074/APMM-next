import { useState } from "react";
import { FilePlus2, RefreshCw, Store } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { errorText } from "../core/domain/resources";
import { appService } from "../core/services/app";
import { installExtension } from "../core/services/extensions";
import { PLUGIN_STATUS_KEYS } from "../core/services/pluginMarket";
import { useActions, useTasks } from "../hooks/useApp";
import {
  extensionInventoryKey,
  extensionSettingsKey,
  useExtensions,
} from "../hooks/useExtensions";
import { SegmentedTabs } from "../shared/SegmentedTabs";
import { AssetToolCard } from "./plugin-market/AssetToolCard";
import { ExtensionMarketCard } from "./plugin-market/ExtensionMarketCard";
import { UiPreviewPluginCard } from "./plugin-market/UiPreviewPluginCard";
import "./plugin-market/plugin-market.css";

/** 集中浏览与管理安装，插件页面由宿主的导航与设置入口呈现。 */
export function PluginMarketPage() {
  const [category, setCategory] = useState("all");
  const [refreshing, setRefreshing] = useState(false);
  const client = useQueryClient();
  const tasks = useTasks();
  const inventory = useExtensions();
  const extensions = inventory.data ?? [];
  const { act, busy, notice, setNotice } = useActions();
  const refresh = async () => {
    setRefreshing(true);
    try {
      await Promise.all([
        ...PLUGIN_STATUS_KEYS.map((key) =>
          client.invalidateQueries({ queryKey: [key] }),
        ),
        client.invalidateQueries({ queryKey: extensionInventoryKey }),
      ]);
    } finally {
      setRefreshing(false);
    }
  };
  const importManifest = async () => {
    try {
      const result = await appService.chooseFiles("extension");
      const path = Array.isArray(result) ? result[0] : result;
      if (!path) return;
      await act(async () => {
        const manifest = await installExtension(path);
        await client.invalidateQueries({
          queryKey: extensionSettingsKey(manifest.id),
        });
        await client.invalidateQueries({ queryKey: extensionInventoryKey });
      }, "插件清单已导入");
    } catch (error) {
      setNotice(errorText(error));
    }
  };
  return (
    <div className="plugin-market-page" data-plugin-drop-zone="true">
      <div className="page-heading">
        <div>
          <div className="eyebrow">PLUGIN MARKET</div>
          <h1>
            <Store size={26} /> 插件市场
          </h1>
          <p>安装后可从侧栏或设置打开插件。</p>
        </div>
        <div className="action-row">
          <button
            className="button subtle"
            disabled={refreshing}
            onClick={() => void refresh()}
          >
            <RefreshCw size={16} /> 刷新状态
          </button>
          <button
            className="button"
            disabled={busy}
            onClick={() => void importManifest()}
          >
            <FilePlus2 size={16} /> 导入插件清单
          </button>
        </div>
      </div>
      {!appService.native && (
        <p className="plugin-market-notice" role="status">
          浏览器模拟：安装、更新、卸载和清单导入只影响当前页面，刷新后重置。
        </p>
      )}
      <p className="plugin-market-drop-hint" role="note">
        把插件 ZIP 拖到此处即可自动识别并安装。
      </p>
      <SegmentedTabs
        label="插件分类"
        variant="underline"
        value={category}
        onChange={setCategory}
        options={[
          {
            value: "all",
            label: "全部插件",
            detail: String(2 + extensions.length),
          },
          { value: "tools", label: "资源处理" },
          { value: "preview", label: "界面预览" },
          { value: "local", label: "本地插件" },
        ]}
      />
      <div className="plugin-market-groups-grid">
        {(category === "all" || category === "tools") && (
          <section
            aria-label="资源处理插件"
            className="plugin-market-group plugin-market-group-single"
          >
            <h2>资源处理</h2>
            <div className="plugin-market-grid">
              <AssetToolCard tasks={tasks.data || []} />
            </div>
          </section>
        )}
        {(category === "all" || category === "preview") && (
          <section
            aria-label="界面预览插件"
            className="plugin-market-group plugin-market-group-single"
          >
            <h2>界面预览</h2>
            <div className="plugin-market-grid">
              <UiPreviewPluginCard tasks={tasks.data || []} />
            </div>
          </section>
        )}
        {(category === "all" || category === "local") &&
          extensions.length > 0 && (
            <section
              className={`plugin-market-group${extensions.length === 1 ? " plugin-market-group-single" : ""}`}
              aria-label="本地插件"
            >
              <h2>本地插件</h2>
              <div className="plugin-market-grid">
                {extensions.map((manifest) => (
                  <ExtensionMarketCard key={manifest.id} manifest={manifest} />
                ))}
              </div>
            </section>
          )}
      </div>
      {category === "local" && !extensions.length && inventory.isSuccess && (
        <p className="muted">从本地导入插件清单即可安装或更新插件。</p>
      )}
      {(notice || inventory.error) && (
        <p className="muted" role="status">
          {notice || errorText(inventory.error)}
        </p>
      )}
      <p className="muted">
        安装与更新进度可在右上角任务进程查看。卸载插件不会删除资源库。
      </p>
    </div>
  );
}
