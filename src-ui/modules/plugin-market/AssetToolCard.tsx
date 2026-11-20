import { useState } from "react";
import { Download, Play, Puzzle, Trash2 } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { IPC } from "../../core/ipc/commands";
import { appService } from "../../core/services/app";
import { queuePluginInstall } from "../../core/services/pluginMarket";
import { bytes, errorText } from "../../core/domain/resources";
import { activeTask } from "../../core/domain/tasks";
import type { TaskSnapshot } from "../../core/ipc/generated/TaskSnapshot";
import { useActions, useBackend, useWorkspace } from "../../hooks/useApp";
import { Modal } from "../../shared/Ui";
import { ThemedSelect } from "../../shared/ThemedSelect";
import { PluginMarketCard } from "./PluginMarketCard";

type ToolStatus = {
  installed: boolean;
  version?: string;
  availableVersion?: string;
  bytes?: number;
  message?: string;
};

/** 保留资产工具的安装、资源提取和检查入口，安装由全局队列持续执行。 */
export function AssetToolCard({ tasks }: { tasks: TaskSnapshot[] }) {
  const query = useBackend<ToolStatus>(IPC.auxiliary_status);
  const workspace = useWorkspace();
  const client = useQueryClient();
  const { act, busy, notice, setNotice } = useActions();
  const [scope, setScope] = useState("all");
  const [release, setRelease] = useState<{
    availableVersion?: string;
    bytes?: number;
  } | null>(null);
  const [confirm, setConfirm] = useState(false);
  const running = tasks.find(
    (task) => task.kind.startsWith("aux-") && activeTask(task),
  );
  const disabled = busy || !!running || !appService.native;
  const data = query.data;
  const installLocal = async () => {
    try {
      const files = await appService.chooseFiles("plugins");
      const path = Array.isArray(files) ? files[0] : files;
      if (path)
        await act(
          () => queuePluginInstall("asset-tool", path),
          "离线安装任务已加入后台队列",
        );
    } catch (error) {
      setNotice(errorText(error));
    }
  };
  return (
    <PluginMarketCard
      title="APMM 资产工具"
      category="资源处理"
      icon={<Puzzle size={24} />}
      status={
        running
          ? "处理中"
          : query.isPending
            ? "检查中"
            : data?.installed
              ? "已安装"
              : "未安装"
      }
      tone={data?.installed ? "success" : ""}
      description="从本地游戏提取原图、建立对应表并诊断缺失资源，保留原尺寸、透明度与完整名称。"
      meta={
        <>
          <strong>{data?.version ? "v" + data.version : "可选工具"}</strong>
          <span>{data?.bytes ? bytes(data.bytes) : "大小由清单提供"}</span>
        </>
      }
      actions={
        <>
          <button
            className="button primary"
            disabled={disabled}
            onClick={() =>
              void act(
                () => queuePluginInstall("asset-tool"),
                "安装任务已加入后台队列",
              )
            }
          >
            <Download size={15} />
            {data?.installed ? "下载并更新" : "下载安装"}
          </button>
          <button
            className="button"
            disabled={disabled}
            onClick={() => void installLocal()}
          >
            本地 ZIP
          </button>
        </>
      }
    >
      <details className="plugin-market-details">
        <summary>工具操作与管理</summary>
        <div>
          <p className="muted">{data?.message || "辅助工具独立安装与更新。"}</p>
          <div className="action-row">
            <button
              className="button"
              disabled={disabled}
              onClick={() =>
                void act(
                  async () =>
                    setRelease(
                      await appService.command(IPC.auxiliary_check_update),
                    ),
                  "更新检查完成",
                )
              }
            >
              检查更新
            </button>
            <button
              className="button danger"
              disabled={disabled || !data?.installed}
              onClick={() => setConfirm(true)}
            >
              <Trash2 size={15} />
              卸载工具
            </button>
          </div>
          {release && (
            <p>
              可用版本 {release.availableVersion || "未知"} ·{" "}
              {release.bytes ? bytes(release.bytes) : "大小未提供"}
            </p>
          )}
          <label className="field">
            提取范围
            <ThemedSelect
              label="提取范围"
              value={scope}
              onValueChange={setScope}
              disabled={disabled}
              options={[
                ["all", "全部资源"],
                ["hero", "角色"],
                ["cards", "全部卡面"],
                ["monster", "怪物"],
                ["relic", "筹码"],
                ["lands", "角色地块"],
                ["cursor", "鼠标样式"],
              ].map(([value, label]) => ({ value, label }))}
            />
          </label>
          <div className="action-row">
            <button
              className="button primary"
              disabled={
                disabled || !data?.installed || !workspace.data?.gameDir
              }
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
              <Play size={15} />
              开始提取
            </button>
            <button
              className="button"
              disabled={disabled || !data?.installed}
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
          </div>
          {!workspace.data?.gameDir && (
            <p className="muted">先在设置中连接游戏目录。</p>
          )}
          <p className="muted">卸载保留已提取的原图和索引。</p>
        </div>
      </details>
      {(notice || query.error || running) && (
        <p className="plugin-market-notice" role="status">
          {notice ||
            (query.error
              ? String(query.error)
              : running?.message || "任务等待中")}
        </p>
      )}
      {confirm && (
        <Modal
          open
          title="卸载 APMM 资产工具"
          onClose={() => setConfirm(false)}
        >
          <div className="wizard-body">
            <p>将卸载资产工具，已提取的原图和索引会保留。</p>
            <div className="action-row">
              <button className="button" onClick={() => setConfirm(false)}>
                取消
              </button>
              <button
                className="button danger"
                disabled={disabled}
                onClick={() =>
                  void act(async () => {
                    await appService.command(IPC.auxiliary_uninstall);
                    setConfirm(false);
                    await client.invalidateQueries({
                      queryKey: [IPC.auxiliary_status],
                    });
                  }, "资产工具已卸载")
                }
              >
                确认卸载
              </button>
            </div>
          </div>
        </Modal>
      )}
    </PluginMarketCard>
  );
}
