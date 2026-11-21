import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  extensionSettingsKey,
  useExtensionSettings,
} from "../../hooks/useExtensions";
import { saveExtensionSetting } from "../../core/services/extensions";
import type { ExtensionPage } from "../../core/ipc/generated/ExtensionPage";
import type { ExtensionSettingValue } from "../../core/ipc/generated/ExtensionSettingValue";
import { Loading } from "../../shared/Ui";
import { ThemedSelect } from "../../shared/ThemedSelect";

/** 以宿主受限控件呈现签名清单内容，插件不能注入脚本或任意 HTML。 */
export function ExtensionContributionPage({
  pluginId,
  page,
}: {
  pluginId: string;
  page: ExtensionPage;
}) {
  const settings = useExtensionSettings(pluginId);
  const queryClient = useQueryClient();
  const [saving, setSaving] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const save = async (key: string, value: ExtensionSettingValue) => {
    setSaving(key);
    setNotice("");
    try {
      const authoritative = await saveExtensionSetting(pluginId, key, value);
      queryClient.setQueryData(extensionSettingsKey(pluginId), authoritative);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    } finally {
      setSaving(null);
    }
  };

  return (
    <div className="plugin-contribution-page">
      <div className="page-heading">
        <div>
          <h1>{page.title}</h1>
          {page.description && <p>{page.description}</p>}
        </div>
      </div>
      {settings.isPending ? (
        <Loading />
      ) : settings.error ? (
        <section className="empty" role="alert">
          <h2>无法读取插件设置</h2>
          <p>{String(settings.error)}</p>
        </section>
      ) : (
        <div className="settings-content">
          {page.blocks.map((block, index) => {
            if (block.kind === "paragraph")
              return <p key={index}>{block.text}</p>;
            const value = settings.data?.[block.key];
            const busy = saving !== null;
            if (block.kind === "toggle")
              return (
                <section
                  className="settings-card"
                  key={block.key + "-" + index}
                >
                  <label className="settings-row">
                    <span>{block.label}</span>
                    <input
                      type="checkbox"
                      checked={
                        typeof value === "boolean" ? value : block.defaultValue
                      }
                      disabled={busy}
                      onChange={(event) =>
                        void save(block.key, event.target.checked)
                      }
                    />
                  </label>
                </section>
              );
            if (block.kind === "textInput")
              return (
                <section
                  className="settings-card"
                  key={block.key + "-" + index}
                >
                  <label className="field">
                    {block.label}
                    <input
                      type="text"
                      maxLength={256}
                      defaultValue={
                        typeof value === "string" ? value : block.defaultValue
                      }
                      key={
                        pluginId +
                        ":" +
                        block.key +
                        ":" +
                        String(value ?? block.defaultValue)
                      }
                      disabled={busy}
                      onBlur={(event) => {
                        const next = event.currentTarget.value;
                        if (
                          next !==
                          (typeof value === "string"
                            ? value
                            : block.defaultValue)
                        )
                          void save(block.key, next);
                      }}
                    />
                  </label>
                </section>
              );
            if (block.kind === "select") {
              const selected =
                typeof value === "string" &&
                block.options.some((option) => option.value === value)
                  ? value
                  : block.defaultValue;
              return (
                <section
                  className="settings-card"
                  key={block.key + "-" + index}
                >
                  <label className="field">
                    {block.label}
                    <ThemedSelect
                      label={block.label}
                      value={selected}
                      disabled={busy}
                      options={block.options}
                      onValueChange={(next) => void save(block.key, next)}
                    />
                  </label>
                </section>
              );
            }
            const shown =
              value === undefined
                ? "未设置"
                : typeof value === "boolean"
                  ? value
                    ? "已启用"
                    : "已关闭"
                  : value;
            return (
              <section
                className="settings-card settings-row"
                key={block.key + "-" + index}
              >
                <span>{block.label}</span>
                <output>{shown}</output>
              </section>
            );
          })}
        </div>
      )}
      {notice && (
        <p className="toast" role="alert">
          {notice}
        </p>
      )}
    </div>
  );
}
