// Modified by OpenAI - 2026-12-10
// 独立资料更新复用后台任务，签名和激活由宿主验证。创建日期：2026-12-10。
import { appService } from "./app";
import { IPC } from "../ipc/commands";
import type { ResourceIndexStatus } from "../ipc/generated/ResourceIndexStatus";
import type { ResourceIndexUpdate } from "../ipc/generated/ResourceIndexUpdate";
import type { ResourceIndexQueryResult } from "../ipc/generated/ResourceIndexQueryResult";

export function createResourceIndexService(api = appService) {
  return {
    status: () => api.command<ResourceIndexStatus>(IPC.resource_index_status),
    check: () =>
      api.command<ResourceIndexStatus>(IPC.resource_index_check_update),
    update: (remote: ResourceIndexUpdate) =>
      api.task("resource-index-update", "更新资源索引库", { remote }),
    importZip: (path: string) =>
      api.command<string>(IPC.resource_index_import, { path }),
    query: (reference: string, catalogRevision?: string) =>
      api.command<ResourceIndexQueryResult>(IPC.resource_index_query, {
        reference,
        ...(catalogRevision ? { catalogRevision } : {}),
      }),
  };
}

export const resourceIndexService = createResourceIndexService();
