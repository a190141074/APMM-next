// 旧库发现是只读查询；同目录接续不再要求选择自己，独立安装的缺失候选持续提示。
// 修改于 2026-11-28：在任务面板中按来源展示实际候选数量与定位入口。
import { useQuery } from "@tanstack/react-query";
import { IPC } from "../core/ipc/commands";
import { appService } from "../core/services/app";
import type { MigrationStatus } from "../core/ipc/generated/MigrationStatus";

export function useMigrationStatus(revision: number) {
  return useQuery({
    queryKey: [IPC.migration_status, { revision }],
    queryFn: () => appService.command<MigrationStatus>(IPC.migration_status),
    enabled: appService.native,
    staleTime: 15000,
  });
}

export function LegacyMigrationNotice({
  revision,
  onReview,
}: {
  revision: number;
  onReview: () => void;
}) {
  const status = useMigrationStatus(revision);
  return <MigrationTaskNotice status={status.data} onReview={onReview} />;
}

export function MigrationTaskNotice({
  status,
  onReview,
}: {
  status?: MigrationStatus;
  onReview: () => void;
}) {
  const sources = status?.sources.filter((source) => source.newMods > 0) || [];
  if (!sources.length) return null;
  return (
    <section
      className="task-reminder"
      role="status"
      aria-label="旧库候选待补齐"
    >
      <h3>发现可补齐的旧库候选</h3>
      <p>
        以下来源仍有未加入当前资源库的候选，包含未应用的备选；检查后再选择导入。
      </p>
      <ul>
        {sources.map((source) => (
          <li key={source.source}>
            <strong>
              {source.newMods} 个候选可补齐
              {source.version ? " · v" + source.version : ""}
            </strong>
            <code>{source.source}</code>
          </li>
        ))}
      </ul>
      <button className="text-button" onClick={onReview}>
        检查旧库备选
      </button>
    </section>
  );
}
