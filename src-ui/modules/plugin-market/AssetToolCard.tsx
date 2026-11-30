// 资产工具卡片补充详情并集中展示版本。修改日期：2026-11-28。
import { useState } from "react";
import { Download, Puzzle, Trash2 } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { IPC } from "../../core/ipc/commands";
import { appService } from "../../core/services/app";
import { queuePluginInstall } from "../../core/services/pluginMarket";
import { bytes, errorText } from "../../core/domain/resources";
import { activeTask } from "../../core/domain/tasks";
import { pluginHasUpdate } from "../../core/domain/pluginMarket";
import type { TaskSnapshot } from "../../core/ipc/generated/TaskSnapshot";
import { useActions, useBackend } from "../../hooks/useApp";
import { Modal } from "../../shared/Ui";
import { PluginMarketCard } from "./PluginMarketCard";

type ToolStatus = {
  installed: boolean;
  version?: string;
  availableVersion?: string;
  bytes?: number;
  message?: string;
};

/** 管理资产工具的版本安装与卸载。 */
export function AssetToolCard({ tasks }: { tasks: TaskSnapshot[] }) {
  const query = useBackend<ToolStatus>(IPC.auxiliary_status);
  const client = useQueryClient();
  const { act, busy, notice, setNotice } = useActions();
  const [release, setRelease] = useState<{
    availableVersion?: string;
    bytes?: number;
  } | null>(null);
  const [confirm, setConfirm] = useState(false);
  const running = tasks.find(
    (task) => task.kind.startsWith("aux-") && activeTask(task),
  );
  const disabled = busy || !!running;
  const data = query.data;
  const availableVersion = release?.availableVersion || data?.availableVersion;
  const updateAvailable =
    data?.installed && pluginHasUpdate(data.version, availableVersion);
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
              ? updateAvailable
                ? "有更新"
                : "已安装"
              : "未安装"
      }
      tone={updateAvailable ? "warning" : data?.installed ? "success" : ""}
      description="从本地游戏提取原图、建立对应表并诊断缺失资源，保留原尺寸、透明度与完整名称。"
      details={
        "安装后可从侧栏打开图片资产工作台，按角色、分类和方向选择范围，查询、预览并提取图片。\n提取需要可读取的本地游戏资源。插件可单独安装和更新，卸载时保留已提取的原图与索引。"
      }
      version={data?.version}
      availableVersion={availableVersion}
      meta={
        <>
          <span>{data?.bytes ? bytes(data.bytes) : "大小由清单提供"}</span>
        </>
      }
      actions={
        <>
          <button
            className="button"
            disabled={disabled}
            onClick={() => void installLocal()}
          >
            本地 ZIP
          </button>
          <button
            className="button subtle"
            disabled={disabled}
            onClick={() =>
              void act(async () => {
                setRelease(
                  await appService.command(IPC.auxiliary_check_update),
                );
              }, "更新检查完成")
            }
          >
            检查更新
          </button>
          {data?.installed && (
            <button
              className="button danger"
              disabled={disabled}
              onClick={() => {
                setNotice("");
                setConfirm(true);
              }}
            >
              <Trash2 size={15} />
              卸载工具
            </button>
          )}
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
        </>
      }
    >
      {release && (
        <p className="plugin-market-notice">
          可用版本 {release.availableVersion || "未知"} ·{" "}
          {release.bytes ? bytes(release.bytes) : "大小未提供"}
        </p>
      )}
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
          closeDisabled={busy}
          title="卸载 APMM 资产工具"
          onClose={() => setConfirm(false)}
        >
          <div className="wizard-body">
            <p>将卸载资产工具，已提取的原图和索引会保留。</p>

            {(busy || notice) && (
              <p role="status">{busy ? "正在卸载…" : notice}</p>
            )}
          </div>
          <footer className="wizard-footer">
            <button
              className="button"
              disabled={busy}
              onClick={() => setConfirm(false)}
            >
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
          </footer>
        </Modal>
      )}
    </PluginMarketCard>
  );
}
