// 资产工具使用宿主全尺寸工作台，提取成果和任务独立于页面保留；修改于 2026-11-27。
import {
  AlertCircle,
  Database,
  FolderOpen,
  RefreshCw,
  ScanLine,
  Store,
} from "lucide-react";
import { IPC } from "../../core/ipc/commands";
import { appService } from "../../core/services/app";
import { assetCategories } from "../../core/domain/assetWorkbench";
import { useBackend, useWorkspace } from "../../hooks/useApp";
import { AssetToolFilters } from "./AssetToolFilters";
import { AssetToolResults } from "./AssetToolResults";
import { AssetToolPreview } from "./AssetToolPreview";
import { AssetToolTaskStrip } from "./AssetToolTaskStrip";
import { AssetToolLegacyControls } from "./AssetToolLegacyControls";
import { useAssetToolWorkbench } from "./AssetToolWorkbench";
import "./AssetToolWorkbench.css";

export const ASSET_TOOL_SCOPE_KEY = "apmm.asset-tool.extract-scope";
export const ASSET_TOOL_SCOPES: ReadonlyArray<readonly [string, string]> = [
  ["all", "全部资源"],
  ...assetCategories.map(({ key, label }) => [key, label] as const),
];

export function AssetToolPage({ onOpenMarket }: { onOpenMarket: () => void }) {
  const model = useAssetToolWorkbench();
  const workspace = useWorkspace();
  const status = useBackend<{
    installed: boolean;
    version?: string;
    message?: string;
  }>(IPC.auxiliary_status);
  const unavailable = !appService.native
    ? "浏览器只展示工作台结构；加载、提取和导出请使用桌面版。"
    : model.check.data && !model.supported
      ? model.check.data.message ||
        "当前插件尚不支持图片工作台，请在插件市场升级。"
      : model.check.data && !model.scopedSupported
        ? "当前插件不支持按范围直接加载和提取，请在插件市场升级。"
        : !workspace.data?.gameDir
          ? "先在设置中连接游戏目录，再加载所需图片。"
          : "";
  const needsScan = model.check.data?.needsScan || model.data.needsScan;
  const coverage = model.data.coverage || (model.data.scannedAt ? "full" : "none");
  const error = model.error || model.check.error;
  return (
    <div className="asset-tool-page asset-tool-workbench">
      <header className="asset-tool-header">
        <div>
          <div className="eyebrow">APMM ASSET WORKBENCH</div>
          <h1>APMM 资产工具</h1>
          <p>发现原版图片，组合提取范围，与资源库同步。</p>
        </div>
        <div className="asset-tool-header-actions">
          <span className="asset-tool-version">
            <Database size={13} />
            {status.data?.version
              ? "v" + status.data.version
              : "插件状态检查中"}
            {model.data.sourceVersion && (
              <small>游戏 {model.data.sourceVersion}</small>
            )}
          </span>
          <button
            className="button subtle"
            title="只检查目录变化，不启动扫描"
            disabled={model.check.isFetching}
            onClick={() => model.refresh()}
          >
            <RefreshCw size={14} />
            检查变化
          </button>
          <button
            className="button primary"
            disabled={!model.canPrepare || !!model.running}
            onClick={() => void model.prepare()}
          >
            <FolderOpen size={15} />
            加载所选范围
          </button>
          <button
            className="button subtle"
            disabled={!model.canRun || !!model.running}
            onClick={() => void model.scan()}
          >
            <ScanLine size={15} />
            扫描全部图片（较慢）
          </button>
          <button
            className="icon-button"
            title="插件市场"
            aria-label="打开插件市场"
            onClick={onOpenMarket}
          >
            <Store size={18} />
          </button>
        </div>
      </header>
      <div
        className={
          "asset-tool-update-notice " + (needsScan ? "needs-scan" : "")
        }
      >
        <span className="asset-tool-status-dot" />
        <span>
          {unavailable ||
            (coverage === "none"
              ? "先选择分类、部位或对象，即可加载或提取所选范围，无需全量扫描。"
              : needsScan
                ? "游戏资源可能已更新，可重新加载或提取所选范围。"
                : coverage === "scoped"
                  ? "当前清单只包含已加载范围，可继续组合其他分类、部位与对象。"
                  : "全部图片清单已就绪，原图按所选范围提取。")}
        </span>
        <small>{coverage === "full" ? "已全量扫描" : "尚未全量扫描"}</small>
      </div>
      {appService.native &&
        status.data?.installed &&
        model.check.data &&
        !model.supported && (
          <AssetToolLegacyControls
            model={model}
            connected={!!workspace.data?.gameDir}
            onOpenMarket={onOpenMarket}
          />
        )}
      {(model.notice || error) && (
        <div className="asset-tool-feedback" role="status">
          <AlertCircle size={14} />
          <span>{model.notice || String(error)}</span>
        </div>
      )}
      {!!model.data.warnings.length && (
        <details className="asset-tool-warnings">
          <summary>{model.data.warnings.length} 条资源提示</summary>
          {model.data.warnings.map((warning, index) => (
            <p key={index}>{warning}</p>
          ))}
        </details>
      )}
      <div
        className="asset-tool-mobile-tabs"
        role="group"
        aria-label="工作台面板"
      >
        {(
          [
            ["filters", "分类与范围"],
            ["results", "图片结果"],
            ["preview", "原图预览"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            aria-pressed={model.mobilePane === key}
            onClick={() => model.setMobilePane(key)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="asset-tool-panes" data-pane={model.mobilePane}>
        <AssetToolFilters model={model} />
        <AssetToolResults model={model} />
        <AssetToolPreview model={model} />
      </div>
      <AssetToolTaskStrip model={model} />
    </div>
  );
}
