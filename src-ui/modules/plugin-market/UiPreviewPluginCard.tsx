import { useState } from "react";
import { Download, PanelsTopLeft, Trash2 } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { appService } from "../../core/services/app";
import { IPC } from "../../core/ipc/commands";
import { queuePluginInstall } from "../../core/services/pluginMarket";
import { bytes, errorText } from "../../core/domain/resources";
import { activeTask } from "../../core/domain/tasks";
import {
  canOpenUiPreview,
  type UiPreviewStatus,
} from "../../core/domain/uiPreview";
import type { TaskSnapshot } from "../../core/ipc/generated/TaskSnapshot";
import { useActions, useBackend } from "../../hooks/useApp";
import { Modal } from "../../shared/Ui";
import { PluginMarketCard } from "./PluginMarketCard";

type PreviewUpdate = {
  availableVersion?: string;
  bytes?: number;
  compatible?: boolean;
  message?: string;
};

/** UI 预览包只在市场管理；安装进入后台队列，预览画布仍由调试页按需创建。 */
export function UiPreviewPluginCard({
  tasks,
  onOpenPreview,
}: {
  tasks: TaskSnapshot[];
  onOpenPreview: () => void;
}) {
  const query = useBackend<UiPreviewStatus>(IPC.ui_preview_status);
  const client = useQueryClient();
  const { act, busy, notice, setNotice } = useActions();
  const [release, setRelease] = useState<PreviewUpdate | null>(null);
  const [confirm, setConfirm] = useState(false);
  const running = tasks.find(
    (task) => task.kind === "ui-preview-install" && activeTask(task),
  );
  const disabled = busy || !!running || !appService.native;
  const data = query.data;
  const install = async () => {
    try {
      const files = await appService.chooseFiles("plugins");
      const path = Array.isArray(files) ? files[0] : files;
      if (path)
        await act(
          () => queuePluginInstall("ui-preview", path),
          "UI 预览安装任务已加入后台队列",
        );
    } catch (error) {
      setNotice(errorText(error));
    }
  };
  return (
    <PluginMarketCard
      title="游戏 UI 预览"
      category="布局与 Mod 预览"
      icon={<PanelsTopLeft size={24} />}
      status={
        running
          ? "安装中"
          : query.isPending
            ? "检查中"
            : data?.installed
              ? data.valid
                ? "已验证"
                : "需要修复"
              : "未安装"
      }
      tone={data?.installed && data.valid ? "success" : ""}
      description="按需安装官方场景与轻量查看器，在调试页浏览游戏布局并预览 Mod 效果。"
      meta={
        <>
          <strong>{data?.version ? "v" + data.version : "独立资源包"}</strong>
          <span>
            {data?.bytes ? bytes(data.bytes) : "本地签名 ZIP"}
            {typeof data?.pages === "number"
              ? " · " + data.pages + " 个页面"
              : ""}
          </span>
        </>
      }
      actions={
        <>
          <button
            className="button primary"
            disabled={disabled}
            onClick={() => void install()}
          >
            <Download size={15} />
            {data?.installed ? "选择更新包" : "安装本地 ZIP"}
          </button>
          <button
            className="button"
            disabled={!canOpenUiPreview(data) || disabled}
            onClick={onOpenPreview}
          >
            打开预览
          </button>
        </>
      }
    >
      <div className="plugin-market-secondary">
        <p className="muted">
          {data?.message ||
            "安装时验证插件签名。离开市场后，安装仍在后台继续。"}
        </p>
        <div className="action-row">
          <button
            className="button"
            disabled={disabled}
            onClick={() =>
              void act(async () => {
                const value = await appService.command<PreviewUpdate>(
                  IPC.ui_preview_check_update,
                );
                setRelease(value);
              }, "UI 预览更新检查完成")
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
            卸载插件
          </button>
        </div>
        {release && (
          <p>
            可用版本 {release.availableVersion || "未知"} ·{" "}
            {release.bytes ? bytes(release.bytes) : "大小未提供"} ·{" "}
            {release.compatible === false ? "不兼容" : "与当前管理器兼容"}
            {release.message ? " · " + release.message : ""}
          </p>
        )}
      </div>
      {(notice || query.error || running) && (
        <p className="plugin-market-notice" role="status">
          {notice ||
            (query.error
              ? String(query.error)
              : running?.message || "安装任务等待中")}
        </p>
      )}
      {confirm && (
        <Modal open title="卸载游戏 UI 预览" onClose={() => setConfirm(false)}>
          <div className="wizard-body">
            <p>将移除 UI 预览插件及其场景文件。资源库与游戏目录不会被修改。</p>
            <div className="action-row">
              <button className="button" onClick={() => setConfirm(false)}>
                取消
              </button>
              <button
                className="button danger"
                disabled={disabled}
                onClick={() =>
                  void act(async () => {
                    await appService.command(IPC.ui_preview_uninstall);
                    setConfirm(false);
                    await client.invalidateQueries({
                      queryKey: [IPC.ui_preview_status],
                    });
                  }, "UI 预览插件已卸载")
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
