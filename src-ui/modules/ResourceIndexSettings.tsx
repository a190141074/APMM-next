// Modified by OpenAI - 2026-12-10
// 资源索引独立于程序版本更新，校验与激活进度复用任务中心。创建日期：2026-12-10。
import type { WorkspaceSnapshot } from "../core/ipc/generated/WorkspaceSnapshot";
import { useActions } from "../hooks/useApp";
import { useResourceIndex } from "../hooks/useResourceIndex";
import { appService } from "../core/services/app";
import { bytes } from "../core/domain/resources";
import { availableResourceIndexRevision } from "../core/domain/resourceIndex";

export function ResourceIndexSettings({
  snapshot,
}: {
  snapshot: WorkspaceSnapshot;
}) {
  const index = useResourceIndex(snapshot);
  const { api, act, busy, notice } = useActions();
  const settings = snapshot.settings;
  const status = index.data;
  const availableRevision = availableResourceIndexRevision(
    status,
    snapshot.catalog,
  );
  const disabled =
    busy || index.checking || index.updating || !appService.native;
  return (
    <section className="settings-card">
      <h2>资源索引</h2>
      <p className="muted">
        独立更新角色、部位与资源关联资料。索引不包含原图，缺少图片仍可识别和导入资源。
      </p>
      <label className="settings-row">
        <span>
          自动检查资源索引更新
          <small>与软件更新分别设置，发现资料更新时在工作区提醒。</small>
        </span>
        <input
          aria-label="自动检查资源索引更新"
          type="checkbox"
          checked={settings.resourceIndexAutoCheck !== false}
          onChange={(event) =>
            void act(() =>
              api.settings({ resourceIndexAutoCheck: event.target.checked }),
            )
          }
        />
      </label>
      <label className="settings-row">
        <span>
          检查间隔<small>1–43200 分钟</small>
        </span>
        <input
          aria-label="资源索引检查间隔（分钟）"
          type="number"
          min="1"
          max="43200"
          defaultValue={settings.resourceIndexIntervalMinutes || 60}
          onBlur={(event) => {
            const minutes = Math.max(
              1,
              Math.min(43200, Math.round(Number(event.target.value)) || 60),
            );
            event.target.value = String(minutes);
            if (minutes !== (settings.resourceIndexIntervalMinutes || 60))
              void act(() =>
                api.settings({ resourceIndexIntervalMinutes: minutes }),
              );
          }}
        />
      </label>
      <div className="settings-row">
        <span>
          当前资料修订
          <small>
            {snapshot.catalog?.revision || status?.revision || "读取中…"}
          </small>
        </span>
        <span>
          {status
            ? `${status.resourceCount.toLocaleString()} 项资源`
            : "正在读取资源数"}
        </span>
      </div>
      <div className="settings-row">
        <span>
          上次检查
          <small>
            {status?.lastCheckedAt
              ? new Date(status.lastCheckedAt * 1000).toLocaleString()
              : "尚未检查"}
          </small>
        </span>
        <button
          className="button"
          disabled={disabled}
          onClick={() =>
            void act(() => index.check(), "资源索引检查完成", {
              refresh: false,
            })
          }
        >
          {index.checking ? "正在检查资源索引…" : "检查资源索引更新"}
        </button>
      </div>
      {status?.message && <p role="status">{status.message}</p>}
      {availableRevision && (
        <div className="update-notes" role="status">
          <strong>可更新资料：{availableRevision}</strong>
          {status?.update && <p>索引包 {bytes(status.update.bytes)}</p>}
          {status?.update?.summary && <p>{status.update.summary}</p>}
        </div>
      )}
      {index.error && <p role="alert">{index.error}</p>}
      <div className="action-row">
        {availableRevision && status?.update && (
          <button
            className="button primary"
            disabled={disabled}
            onClick={() =>
              void act(index.update, "资源索引更新已加入任务中心", {
                refresh: "tasks",
              })
            }
          >
            一键更新索引
          </button>
        )}
        <button
          className="button"
          disabled={disabled}
          onClick={() =>
            void (async () => {
              const chosen = await act(
                () => api.chooseFiles("plugins", false),
                "",
                { refresh: false },
              );
              const path = Array.isArray(chosen) ? chosen[0] : chosen;
              if (path)
                await act(
                  () => index.importZip(path),
                  "离线索引导入已加入任务中心",
                  { refresh: "tasks" },
                );
            })()
          }
        >
          导入离线索引 ZIP
        </button>
      </div>
      <p className="muted">
        下载、签名校验与激活进度可在任务中心查看；更新失败时保留当前资料。
      </p>
      {index.updating && <p role="status">资源索引更新正在后台处理…</p>}
      {!appService.native && <p className="muted">检查与导入请使用桌面版。</p>}
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}
