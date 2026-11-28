// 所选范围与后台进度常驻显示，取消由全局任务队列处理；修改于 2026-11-27。
// 修改于 2026-11-28：进度按当前阶段解释，校验与清理总量未知时持续显示活动状态。
import { useState } from "react";
import {
  CheckCircle2,
  Download,
  ListChecks,
  LoaderCircle,
  Play,
  RotateCcw,
  Square,
  X,
} from "lucide-react";
import { activeTask } from "../../core/domain/tasks";
import { assetTaskErrors } from "../../core/domain/assetWorkbench";
import { taskPhaseLabel } from "../../core/domain/taskResults";
import type { AssetToolWorkbench } from "./AssetToolWorkbench";

export function AssetToolTaskStrip({ model }: { model: AssetToolWorkbench }) {
  const [includeAtlases, setIncludeAtlases] = useState(false);
  const task = model.running || model.latest;
  const errors = assetTaskErrors(task?.result);
  const failedIds = errors.filter((error) => error.id);
  const active = task && activeTask(task);
  const hasTotal =
    task?.total != null && Number.isFinite(task.total) && task.total > 0;
  const progress =
    hasTotal && Number.isFinite(task.done)
      ? Math.min(100, Math.max(0, (task.done / task.total!) * 100))
      : null;
  const phaseLabel = taskPhaseLabel(task?.phase || "prepare");
  const counts = hasTotal
    ? `${task!.done.toLocaleString()} / ${task!.total!.toLocaleString()}`
    : "总量未知";
  const message = task?.message || "尚未提交提取任务";
  return (
    <footer className="asset-tool-task-strip" aria-label="所选图片与后台任务">
      {!!model.ranges.length && (
        <div className="asset-tool-range-chips" aria-label="待处理范围">
          {model.ranges.map((scope) => (
            <span key={scope.id}>
              {scope.name}
              <button
                aria-label={`移除范围 ${scope.name}`}
                onClick={() => model.removeRange(scope.id)}
              >
                <X size={11} />
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="asset-tool-selection-bar">
        <div className="asset-tool-selected-count">
          <ListChecks size={19} />
          <span>
            {model.selected.length ? (
              <>
                已选 <strong>{model.selected.length.toLocaleString()}</strong>{" "}
                张
              </>
            ) : (
              <>
                本次范围{" "}
                <strong>
                  {model.ranges.length ||
                    (model.canPrepare || model.canExtract ? 1 : 0)}
                </strong>{" "}
                组
              </>
            )}
            <small>
              {model.ranges.length
                ? `${model.ranges.length} 个范围 · 提交时重新匹配`
                : model.canPrepare
                  ? "当前筛选范围 · 提交时匹配"
                  : "可组合多个分类与对象"}
            </small>
          </span>
          {(!!model.selected.length || !!model.ranges.length) && (
            <button className="text-button" onClick={model.clear}>
              清空
            </button>
          )}
          {!!model.selected.length && (
            <button
              className="text-button"
              onClick={() => model.setQuery({ ids: model.selected })}
            >
              仅看已选
            </button>
          )}
          {!!model.excludedCount && (
            <button className="text-button" onClick={model.restoreExcluded}>
              恢复排除 {model.excludedCount} 张
            </button>
          )}
        </div>
        <div className="asset-tool-primary-actions">
          <label className="asset-tool-inline-check">
            <input
              type="checkbox"
              checked={includeAtlases}
              onChange={(event) => setIncludeAtlases(event.target.checked)}
            />
            包含来源图集
          </label>
          <button
            className="button"
            disabled={!model.canRun || !model.selected.length}
            onClick={() => void model.exportSelected(includeAtlases)}
          >
            <Download size={15} />
            导出 PNG
          </button>
          <button
            className="button primary"
            disabled={!model.canExtract}
            onClick={() => void model.extract()}
          >
            <Play size={14} />
            提取所选范围
          </button>
        </div>
      </div>
      <div
        className={`asset-tool-task-status ${errors.length ? "has-errors" : ""}`}
        role="status"
      >
        {active ? (
          <LoaderCircle size={14} className="spin" />
        ) : task?.status === "completed" ? (
          <CheckCircle2 size={14} />
        ) : (
          <Square size={12} />
        )}
        <span title={message}>{message}</span>
        {model.activeCount > 1 && (
          <small>{model.activeCount - 1} 项排队中</small>
        )}
        <small>
          {active
            ? `当前阶段：${phaseLabel} · ${counts}`
            : "独立素材为主 · 原尺寸与透明边保留"}
        </small>
        {active && task?.canCancel && (
          <button
            className="text-button"
            disabled={model.pending}
            onClick={() => void model.cancel(task.id)}
          >
            取消
          </button>
        )}
        {!active && !!failedIds.length && (
          <button
            className="text-button"
            disabled={!model.canRun}
            onClick={() => task && void model.retry(task.id)}
          >
            <RotateCcw size={12} />
            重试失败项
          </button>
        )}
        {!active && !failedIds.length && task?.canRetry && (
          <button
            className="text-button"
            disabled={!model.canRun}
            onClick={() => void model.retry(task.id)}
          >
            <RotateCcw size={12} />
            重试任务
          </button>
        )}
      </div>
      {active && (
        <div
          className={`asset-tool-progress ${progress === null ? "indeterminate" : ""}`}
          role="progressbar"
          aria-label="图片处理进度"
          aria-valuetext={`${phaseLabel} · ${counts}`}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress ?? undefined}
        >
          <span style={{ width: progress === null ? "30%" : `${progress}%` }} />
        </div>
      )}
      {!!errors.length && (
        <details className="asset-tool-task-errors">
          <summary>{errors.length} 项未完整处理 · 查看原因</summary>
          <ul>
            {errors.slice(0, 30).map((error, index) => (
              <li key={`${error.id || error.name}/${index}`}>
                <code>{error.name}</code>
                <span>{error.message}</span>
              </li>
            ))}
          </ul>
          {errors.length > 30 && <p>完整结果可在任务中心查看。</p>}
        </details>
      )}
    </footer>
  );
}
