// Modified by OpenAI - 2026-12-01
// Modified by OpenAI - 2026-12-10。
import { useState } from "react";
import type { InstallPlan } from "../../core/ipc/generated/InstallPlan";
import { Modal } from "../../shared/Ui";
import { ThemedSelect } from "../../shared/ThemedSelect";
import { workshopService } from "../../core/services/workshop";
import { useActions } from "../../hooks/useApp";
export function InstallDialog({
  plan,
  onClose,
}: {
  plan: InstallPlan;
  onClose: () => void;
}) {
  const [apply, setApply] = useState(false);
  const eligible = plan.entries.filter((entry) => !entry.disabled);
  const [selection, setSelection] = useState<Record<string, string>>(() =>
    eligible.length === 1 ? { [eligible[0].canonical]: eligible[0].name } : {},
  );
  const { act, busy, notice } = useActions();
  const applyFiles = apply ? Object.values(selection).filter(Boolean) : [];
  const slots = [...new Set(plan.entries.map((e) => e.canonical))];
  return (
    <Modal
      open
      wide
      title={`获取 ${plan.work.title}`}
      closeDisabled={busy}
      onClose={onClose}
    >
      <div className="wizard-body">
        <label className="check">
          <input
            type="checkbox"
            checked={apply}
            disabled={busy || !plan.canApply || !eligible.length}
            onChange={(e) => setApply(e.target.checked)}
          />
          加入并应用到游戏
        </label>
        <p>
          {apply
            ? applyFiles.length
              ? `确认后会应用所选的 ${applyFiles.length} 个候选。`
              : "请选择至少一个要应用的候选。"
            : "加入本地库，保留当前应用状态。"}
        </p>
        {!plan.canApply && <small>连接游戏目录后可选择应用。</small>}
        {plan.canApply && !eligible.length && (
          <small>当前作品没有可应用的候选。</small>
        )}
        {slots.map((slot) => {
          const entries = plan.entries.filter((e) => e.canonical === slot);
          return (
            <section key={slot} className="workshop-slot">
              <strong>{slot}</strong>
              <small>
                当前候选：{entries[0].currentHash?.slice(0, 12) || "未应用"} ·
                游戏文件：{entries[0].gameHashes.length} 个
              </small>
              {entries.map((e) => (
                <div key={e.name}>
                  {e.sourceName}{" "}
                  <small>
                    {e.duplicate ? "库内已存在" : "新增候选"} ·{" "}
                    {e.sha256.slice(0, 12)}
                    {e.disabled ? " · 已禁用" : ""}
                  </small>
                </div>
              ))}
              {apply && (
                <ThemedSelect
                  label={`${slot} 应用候选`}
                  disabled={busy}
                  value={selection[slot] || ""}
                  onValueChange={(name) =>
                    setSelection((old) => ({ ...old, [slot]: name }))
                  }
                  options={[
                    { value: "", label: "保留当前应用" },
                    ...entries
                      .filter((e) => !e.disabled)
                      .map((e) => ({
                        value: e.name,
                        label: `${e.sourceName} · ${e.sha256.slice(0, 8)}`,
                      })),
                  ]}
                />
              )}
            </section>
          );
        })}
        {notice && <p role="status">{notice}</p>}
      </div>
      <footer className="wizard-footer">
        <button className="button" disabled={busy} onClick={onClose}>
          取消
        </button>
        <button
          className="button primary"
          disabled={busy || (apply && !applyFiles.length)}
          onClick={() =>
            void act(async () => {
              await workshopService.install({
                id: plan.work.id,
                workFingerprint: plan.workFingerprint,
                localFingerprint: plan.localFingerprint,
                catalogRevision: plan.catalogRevision,
                applyFiles,
              });
              onClose();
            }, "任务已加入后台队列")
          }
        >
          {apply ? "确认加入并应用" : "加入本地库"}
        </button>
      </footer>
    </Modal>
  );
}
