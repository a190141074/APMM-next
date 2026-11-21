import { useState } from "react";
import { Play, RefreshCw, Store } from "lucide-react";
import { IPC } from "../../core/ipc/commands";
import { appService } from "../../core/services/app";
import { bytes } from "../../core/domain/resources";
import { activeTask } from "../../core/domain/tasks";
import {
  useActions,
  useBackend,
  useTasks,
  useWorkspace,
} from "../../hooks/useApp";
import { ThemedSelect } from "../../shared/ThemedSelect";

export const ASSET_TOOL_SCOPE_KEY = "apmm.asset-tool.extract-scope";
export const ASSET_TOOL_SCOPES = [
  ["all", "全部资源"],
  ["hero", "角色"],
  ["cards", "全部卡面"],
  ["monster", "怪物"],
  ["relic", "筹码"],
  ["lands", "角色地块"],
  ["cursor", "鼠标样式"],
] as const;
type Scope = (typeof ASSET_TOOL_SCOPES)[number][0];
function savedScope(): Scope {
  const value = localStorage.getItem(ASSET_TOOL_SCOPE_KEY);
  return ASSET_TOOL_SCOPES.some(([key]) => key === value)
    ? (value as Scope)
    : "all";
}

/** 提供资产工具的提取与检查操作；任务交由宿主全局队列继续管理。 */
export function AssetToolPage({ onOpenMarket }: { onOpenMarket: () => void }) {
  const workspace = useWorkspace();
  const tasks = useTasks();
  const status = useBackend<{
    installed: boolean;
    version?: string;
    bytes?: number;
    message?: string;
  }>(IPC.auxiliary_status);
  const { act, busy, notice } = useActions();
  const [scope, setScope] = useState<Scope>(savedScope);
  const running = tasks.data?.find(
    (task) => task.kind.startsWith("aux-") && activeTask(task),
  );
  const disabled = busy || !!running || !appService.native;
  const changeScope = (next: string) => {
    if (!ASSET_TOOL_SCOPES.some(([key]) => key === next)) return;
    localStorage.setItem(ASSET_TOOL_SCOPE_KEY, next);
    setScope(next as Scope);
  };

  return (
    <div className="asset-tool-page">
      <div className="page-heading">
        <div>
          <div className="eyebrow">APMM ASSET TOOL</div>
          <h1>APMM 资产工具</h1>
          <p>从本地游戏提取原图，建立对应表并诊断缺失资源。</p>
        </div>
        <button
          className="button subtle"
          onClick={() => void status.refetch()}
          disabled={status.isFetching}
        >
          <RefreshCw size={16} /> 刷新状态
        </button>
      </div>
      <section className="settings-card">
        <div className="settings-row">
          <span>
            插件状态
            <small>
              {status.data?.message || "安装完成后可执行提取和资源检查。"}
            </small>
          </span>
          <strong>
            {status.data?.version ? "v" + status.data.version : "已安装"}
          </strong>
        </div>
        <div className="settings-row">
          <span>已安装文件</span>
          <span>{status.data?.bytes ? bytes(status.data.bytes) : "—"}</span>
        </div>
        <label className="field">
          提取范围
          <ThemedSelect
            label="提取范围"
            value={scope}
            disabled={disabled}
            options={ASSET_TOOL_SCOPES.map(([value, label]) => ({
              value,
              label,
            }))}
            onValueChange={changeScope}
          />
        </label>
        <div className="action-row">
          <button
            className="button primary"
            disabled={disabled || !workspace.data?.gameDir}
            onClick={() =>
              void act(
                () =>
                  appService.task("aux-run", "提取游戏原图", {
                    command: "sync",
                    category: scope,
                    gameDir: workspace.data?.gameDir,
                  }),
                "提取任务已加入后台队列",
              )
            }
          >
            <Play size={15} /> 开始提取
          </button>
          <button
            className="button"
            disabled={disabled || !workspace.data?.gameDir}
            onClick={() =>
              void act(
                () =>
                  appService.task("aux-run", "检查游戏资源", {
                    command: "check",
                    gameDir: workspace.data?.gameDir,
                  }),
                "检查任务已加入后台队列",
              )
            }
          >
            检查资源
          </button>
          <button className="button" onClick={onOpenMarket}>
            <Store size={15} /> 插件市场
          </button>
        </div>
        {!workspace.data?.gameDir && (
          <p className="muted">先在设置中连接游戏目录。</p>
        )}
        <p className="muted">
          已提取的原图和索引由资源库管理；卸载工具不会删除它们。
        </p>
      </section>
      {(notice || status.error || running) && (
        <p className="plugin-market-notice" role="status">
          {notice ||
            (status.error
              ? String(status.error)
              : running?.message || "任务等待中")}
        </p>
      )}
    </div>
  );
}
