// UI 预览卡片补充详情并集中展示版本。修改日期：2026-11-28。
// Modified by OpenAI - 2026-12-10。插件未发布时仅保留本地管理，不提供在线检查。
import { useState } from "react";
import { Download, PanelsTopLeft, Trash2 } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { appService } from "../../core/services/app";
import { IPC } from "../../core/ipc/commands";
import { queuePluginInstall } from "../../core/services/pluginMarket";
import { bytes, errorText } from "../../core/domain/resources";
import { activeTask } from "../../core/domain/tasks";
import type { UiPreviewStatus } from "../../core/domain/uiPreview";
import type { TaskSnapshot } from "../../core/ipc/generated/TaskSnapshot";
import { useActions, useBackend } from "../../hooks/useApp";
import { Modal } from "../../shared/Ui";
import { PluginMarketCard } from "./PluginMarketCard";

/** UI 预览包在市场管理签名安装与版本。 */
export function UiPreviewPluginCard({ tasks }: { tasks: TaskSnapshot[] }) {
  const query = useBackend<UiPreviewStatus>(IPC.ui_preview_status);
  const client = useQueryClient();
  const { act, busy, notice, setNotice } = useActions();
  const [confirm, setConfirm] = useState(false);
  const running = tasks.find(
    (task) => task.kind === "ui-preview-install" && activeTask(task),
  );
  const disabled = busy || !!running;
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
      unpublished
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
      description="按需安装官方场景与轻量查看器，在侧栏独立页面浏览游戏布局并预览 Mod 效果。"
      details={
        "安装通过验证的插件后，可从侧栏打开游戏 UI 预览，浏览官方场景并查看 Mod 图片在布局中的效果。\n插件携带独立查看器与场景资源，安装后可离线浏览。预览不会将 Mod 应用到游戏；卸载会移除插件及场景文件，保留资源库。"
      }
      version={data?.version ?? undefined}
      meta={
        <>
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
              卸载插件
            </button>
          )}
          <button
            className="button"
            disabled={disabled}
            onClick={() => void install()}
          >
            <Download size={15} />
            {data?.installed ? "选择更新包" : "安装本地 ZIP"}
          </button>
          <button
            className="button primary"
            disabled
            title="插件仍在开发中，暂未发布下载。"
          >
            敬请期待
          </button>
        </>
      }
    >
      <p className="plugin-market-notice" role="note">
        插件仍在开发中，暂未发布下载。
      </p>
      {data?.installed && !data.valid && data.message && (
        <p className="plugin-market-notice" role="status">
          {data.message}
        </p>
      )}
      {(notice || query.error || running) && (
        <p className="plugin-market-notice" role="status">
          {notice ||
            (query.error
              ? String(query.error)
              : running?.message || "安装任务等待中")}
        </p>
      )}
      {confirm && (
        <Modal
          open
          closeDisabled={busy}
          title="卸载游戏 UI 预览"
          onClose={() => setConfirm(false)}
        >
          <div className="wizard-body">
            <p>将移除 UI 预览插件及其场景文件。资源库与游戏目录不会被修改。</p>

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
          </footer>
        </Modal>
      )}
    </PluginMarketCard>
  );
}
