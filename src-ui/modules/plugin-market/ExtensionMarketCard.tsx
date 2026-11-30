// 本地扩展共用详情空态与右上角版本展示。修改日期：2026-11-28。
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Puzzle, Trash2 } from "lucide-react";
import type { ExtensionManifest } from "../../core/ipc/generated/ExtensionManifest";
import { uninstallExtension } from "../../core/services/extensions";
import { useActions } from "../../hooks/useApp";
import {
  extensionInventoryKey,
  extensionSettingsKey,
} from "../../hooks/useExtensions";
import { Modal } from "../../shared/Ui";
import { PluginMarketCard } from "./PluginMarketCard";

export function ExtensionMarketCard({
  manifest,
}: {
  manifest: ExtensionManifest;
}) {
  const client = useQueryClient();
  const { act, busy, notice, setNotice } = useActions();
  const [confirm, setConfirm] = useState(false);
  const close = () => {
    if (!busy) setConfirm(false);
  };
  const uninstall = () =>
    act(async () => {
      await uninstallExtension(manifest.id);
      await client.invalidateQueries({ queryKey: extensionInventoryKey });
      client.removeQueries({ queryKey: extensionSettingsKey(manifest.id) });
    });

  return (
    <PluginMarketCard
      title={manifest.name}
      category="本地插件"
      icon={<Puzzle size={24} />}
      status="已安装"
      tone="success"
      description={manifest.description}
      version={manifest.version}
      meta={
        <>
          <span title={manifest.id}>{manifest.author}</span>
        </>
      }
      actions={
        <button
          className="button danger"
          disabled={busy}
          onClick={() => {
            setNotice("");
            setConfirm(true);
          }}
        >
          <Trash2 size={15} /> 卸载插件
        </button>
      }
    >
      {confirm && (
        <Modal
          open
          closeDisabled={busy}
          title={"卸载 " + manifest.name}
          onClose={close}
        >
          <div className="wizard-body">
            <p>插件入口会从侧栏和设置中移除。已保存的插件选项会保留。</p>
            {notice && (
              <p className="muted" role="status">
                {notice}
              </p>
            )}
          </div>
          <footer className="wizard-footer">
            <button className="button" disabled={busy} onClick={close}>
              取消
            </button>
            <button
              className="button danger"
              disabled={busy}
              onClick={() => void uninstall()}
            >
              确认卸载
            </button>
          </footer>
        </Modal>
      )}
    </PluginMarketCard>
  );
}
