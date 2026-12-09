// APX 目录按渠道保存；手动指定后可保留路径或参与版本更新时的自动修正。
// 修改日期：2026-12-08。同一安装的根目录与 Data 关联确认，避免重复选择及混配。
import { useRef, useState } from "react";
import { useActions } from "../hooks/useApp";
import {
  manualDirectoryPolicy,
  planDirectoryRepair,
  selectedDirectoryRepairs,
  shouldConfirmManualDirectory,
} from "../core/domain/apxDirectories";
import type { PluginDirectories } from "../core/ipc/generated/PluginDirectories";
import { IPC } from "../core/ipc/commands";
import { Modal } from "../shared/Ui";

const fields = [
  ["locallow", "LocalLow 目录", "locallowDir"],
  ["data", "游戏 Data 目录", "gameDataDir"],
  ["root", "游戏根目录", "gameRootDir"],
] as const;
type FieldKey = (typeof fields)[number][0];
type RepairChoice = { which: string; paths: string[] };

export function ApxDirectories({
  platform,
  platformLabel,
  data,
  defaultPolicy,
  waiting,
  onRefresh,
}: {
  platform: string;
  platformLabel: string;
  data: Record<string, any> | undefined;
  defaultPolicy?: string;
  waiting: boolean;
  onRefresh: () => Promise<unknown>;
}) {
  const { api, act, busy, notice, setNotice } = useActions();
  const [manual, setManual] = useState<{
    which: FieldKey;
    label: string;
    path: string;
  } | null>(null);
  const [repair, setRepair] = useState<{
    choices: RepairChoice[];
    selected: Partial<Record<FieldKey, string>>;
    missing: string[];
    linkedData?: Record<string, string>;
  } | null>(null);
  const actionButton = useRef<HTMLButtonElement | null>(null);
  const disabled = waiting || busy || platform === "CN_ANDROID";

  const save = async (which: FieldKey, path: string, policy: string) => {
    await api.command<PluginDirectories>(IPC.plugin_set_directory, {
      platform,
      which,
      path,
      policy,
    });
    await onRefresh();
  };

  const chooseManualDirectory = async (which: FieldKey, label: string) => {
    const path = await api.chooseDirectory();
    if (!path) return;
    if (shouldConfirmManualDirectory(defaultPolicy)) {
      setManual({ which, label, path });
      return;
    }
    const policy = manualDirectoryPolicy(defaultPolicy, undefined) || "repair";
    await act(() => save(which, path, policy), "手动目录已保存");
  };

  const commitManual = (choice: "keep" | "once" | "silent") => {
    if (!manual) return;
    const current = manual;
    void act(
      async () => {
        if (choice === "silent")
          await api.settings({ pluginDirectoryDefaultPolicy: "keep" });
        await save(
          current.which,
          current.path,
          choice === "once" ? "once" : "keep",
        );
        setManual(null);
      },
      choice === "once" ? "本次手动目录已保存" : "手动目录已保存并保留",
    );
  };

  const repairAll = () => {
    setNotice("");
    void act(
      async () => {
        const found = await Promise.all(
          fields.map(async ([which]) => ({
            which,
            paths: await api.command<string[]>(IPC.plugin_match_directory, {
              platform,
              which,
              repair: true,
            }),
          })),
        );
        const plan = planDirectoryRepair(found);
        for (const item of plan.apply)
          await api.command(IPC.plugin_set_directory, {
            platform,
            which: item.which,
            path: item.path,
            policy: "repair",
          });
        if (plan.apply.length) await onRefresh();
        if (plan.choices.length) {
          setRepair({ ...plan, selected: {} });
          return;
        }
        setNotice(
          plan.apply.length
            ? "已修复当前渠道可唯一确认的目录"
            : "未找到可自动确认的目录，请检查游戏安装位置",
        );
      },
      "",
      { refresh: false },
    );
  };

  const commitRepair = () => {
    if (!repair) return;
    const selections = selectedDirectoryRepairs(repair, repair.selected);
    if (!selections) return;
    void act(async () => {
      for (const item of selections)
        await api.command(IPC.plugin_set_directory, {
          platform,
          which: item.which,
          path: item.path,
          policy: "repair",
        });
      await onRefresh();
      setRepair(null);
    }, "所选目录已修复");
  };

  return (
    <>
      <details className="settings-card apx-directories" open>
        <summary className="apx-directory-summary">
          <span>目录设置与定位 · {platformLabel}</span>
          <button
            ref={actionButton}
            className="button primary"
            disabled={disabled}
            onClick={(event) => {
              event.preventDefault();
              repairAll();
            }}
          >
            一键修复
          </button>
        </summary>
        <p className="muted">
          各平台单独保存目录。软件版本更新后自动修正可确认的路径；可在手动指定时选择保留。
        </p>
        {fields.map(([which, label, field]) => (
          <div className="directory-row" key={which}>
            <div>
              <strong>{label}</strong>
              <code>{data?.[field] || "尚未定位"}</code>
            </div>
            <button
              className="button"
              disabled={disabled}
              onClick={() =>
                void chooseManualDirectory(which, label).catch((error) =>
                  setNotice(String(error)),
                )
              }
            >
              指定
            </button>
            <button
              className="button"
              disabled={disabled || !data?.[field]}
              onClick={() =>
                void act(
                  () => api.command(IPC.plugin_open_dir, { platform, which }),
                  "已打开目录",
                  { refresh: false },
                )
              }
            >
              打开
            </button>
          </div>
        ))}
        {!manual && !repair && notice && (
          <div className="inline-notice" role="status">
            {notice}
          </div>
        )}
      </details>
      {manual && (
        <Modal
          open
          title="是否保留手动指定的目录？"
          closeDisabled={busy}
          returnFocus={() => actionButton.current}
          onClose={() => setManual(null)}
        >
          <div className="wizard-body">
            <p>
              已指定 {manual.label}：<code>{manual.path}</code>
            </p>
            <p className="muted">
              “是”会长期保留此路径；“仅一次”保留到下次软件更新；“不再提醒”以后指定的路径默认保留。
            </p>
            <div className="dialog-footer">
              <button
                className="button primary"
                disabled={busy}
                onClick={() => commitManual("keep")}
              >
                是
              </button>
              <button
                className="button"
                disabled={busy}
                onClick={() => commitManual("once")}
              >
                仅一次
              </button>
              <button
                className="button subtle"
                disabled={busy}
                onClick={() => commitManual("silent")}
              >
                不再提醒
              </button>
            </div>
            <button
              className="button"
              disabled={busy}
              onClick={() => setManual(null)}
            >
              取消
            </button>
          </div>
        </Modal>
      )}
      {repair && (
        <Modal
          open
          title="选择需要修复的目录"
          closeDisabled={busy}
          returnFocus={() => actionButton.current}
          onClose={() => setRepair(null)}
        >
          <div className="wizard-body">
            <p>
              检测到多个安装，请选择实际使用的位置。游戏根目录和 Data
              目录会使用同一安装。
            </p>
            {repair.choices.map(({ which, paths }) => {
              const label = fields.find(([key]) => key === which)?.[1] || which;
              return (
                <div className="directory-repair-choice" key={which}>
                  <strong>{label}</strong>
                  {paths.map((path) => (
                    <button
                      className={`button ${repair.selected[which as FieldKey] === path ? "primary" : ""}`}
                      key={path}
                      disabled={busy}
                      onClick={() =>
                        setRepair((current) =>
                          current
                            ? {
                                ...current,
                                selected: {
                                  ...current.selected,
                                  [which]: path,
                                },
                              }
                            : current,
                        )
                      }
                    >
                      {path}
                    </button>
                  ))}
                </div>
              );
            })}
            {repair.missing.length > 0 && (
              <p className="muted">
                未找到：
                {repair.missing
                  .map(
                    (key) =>
                      fields.find(([field]) => field === key)?.[1] || key,
                  )
                  .join("、")}
                。
              </p>
            )}
            <button
              className="button primary"
              disabled={
                busy ||
                repair.choices.some(
                  ({ which }) => !repair.selected[which as FieldKey],
                )
              }
              onClick={commitRepair}
            >
              应用所选目录
            </button>
            <button
              className="button"
              disabled={busy}
              onClick={() => setRepair(null)}
            >
              取消
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}
