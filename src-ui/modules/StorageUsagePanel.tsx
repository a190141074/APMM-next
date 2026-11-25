// 存储面板只读取统计快照并打开固定类别位置，不改变资源、缓存或恢复材料。
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  formatStorageBytes,
  storageUsageService,
} from "../core/services/storageUsage";
import "./storage-usage.css";

function errorText(value: unknown): string {
  return value instanceof Error ? value.message : String(value);
}
function locationState(state: string): string {
  switch (state) {
    case "missing":
      return "未生成或已不存在";
    case "link":
      return "链接或重解析点，已跳过";
    case "overlap":
      return "与其他位置重叠，已单独计入";
    case "partial":
      return "部分读取失败";
    case "error":
      return "无法读取";
    default:
      return "已统计";
  }
}
export function StorageUsagePanel() {
  const usage = useQuery({
    queryKey: ["storage_usage"],
    queryFn: storageUsageService.usage,
    staleTime: 30_000,
    retry: false,
  });
  const reveal = useMutation({ mutationFn: storageUsageService.reveal });
  const partial = usage.data?.entries.some(
    (entry) => entry.errorCount > 0 || entry.skippedLinks > 0,
  );
  return (
    <section
      className="settings-card storage-usage"
      aria-labelledby="storage-usage-title"
    >
      <div className="storage-usage-heading">
        <div>
          <h2 id="storage-usage-title">存储空间</h2>
          <p>
            只读统计逻辑字节与文件数。重叠位置只计算一次，链接不进入；统计期间文件仍可能变化。
          </p>
        </div>
        <button
          className="button"
          disabled={usage.isFetching}
          onClick={() => void usage.refetch()}
        >
          {usage.isFetching ? "统计中…" : "重新统计"}
        </button>
      </div>
      {usage.isPending && <p role="status">正在统计存储空间…</p>}
      {usage.isError && (
        <p role="alert" className="danger">
          存储统计失败：{errorText(usage.error)}
        </p>
      )}
      {reveal.isError && (
        <p role="alert" className="danger">
          打开位置失败：{errorText(reveal.error)}
        </p>
      )}
      {usage.data && (
        <>
          <p className="storage-usage-total">
            {partial ? "已读取部分" : "已统计"}：
            {formatStorageBytes(usage.data.bytes)} ·{" "}
            {usage.data.files.toLocaleString()}{" "}
            个文件。此值不代表磁盘实际分配空间。
          </p>
          {!usage.data.entries.length && <p>没有可统计的位置。</p>}
          <div className="storage-usage-list">
            {usage.data.entries.map((entry) => (
              <article className="storage-usage-entry" key={entry.category}>
                <div className="storage-usage-entry-heading">
                  <h3>{entry.label}</h3>
                  <strong>
                    {formatStorageBytes(entry.bytes)} ·{" "}
                    {entry.files.toLocaleString()} 个文件
                  </strong>
                </div>
                <p>{entry.owner}</p>
                <div className="storage-usage-flags">
                  <span>{entry.protected ? "受保护" : "派生资料"}</span>
                  <span>
                    {entry.rebuildable
                      ? "可重新生成或下载"
                      : "不可视为可重建资料"}
                  </span>
                  {entry.errorCount > 0 && (
                    <span className="danger">读取失败 {entry.errorCount}</span>
                  )}
                  {entry.skippedLinks > 0 && (
                    <span>跳过链接 {entry.skippedLinks}</span>
                  )}
                  {entry.overlapRoots > 0 && (
                    <span>排除重叠 {entry.overlapRoots}</span>
                  )}
                </div>
                {entry.locations.map((location, index) => (
                  <div
                    className="storage-usage-location"
                    key={`${location.path}-${index}`}
                  >
                    <code>{location.path}</code>
                    <span>{locationState(location.state)}</span>
                  </div>
                ))}
                {!!entry.errors.length && (
                  <details className="storage-usage-errors">
                    <summary>读取错误详情（最多显示 32 条）</summary>
                    <ul>
                      {entry.errors.map((error, index) => (
                        <li key={index}>{error}</li>
                      ))}
                    </ul>
                  </details>
                )}
                <button
                  className="button"
                  aria-label={`打开 ${entry.label} 位置`}
                  title="打开此类别的首个可用位置"
                  disabled={
                    reveal.isPending ||
                    !entry.locations.some((location) => location.canReveal)
                  }
                  onClick={() => reveal.mutate(entry.category)}
                >
                  打开位置
                </button>
              </article>
            ))}
          </div>
        </>
      )}
    </section>
  );
}
