// 包预览复用当前资源库的图片与身份；示例包不访问本地文件或解密真实 APMod。
import { IPC } from "./commands";
import { slotOfResource } from "../domain/resources";
import type { WorkspaceSnapshot } from "./generated/WorkspaceSnapshot";

type PreviewRow = {
  id: string;
  meta: Record<string, unknown>;
  previewUrl: string | null;
  hash: string;
  status: string;
  path?: string;
};
const queues = new Map<
  string,
  { owner: WorkspaceSnapshot; rows: PreviewRow[] }
>();
export function previewCandidates(workspace: WorkspaceSnapshot) {
  return workspace.resources.flatMap((resource) =>
    resource.files
      .filter((file) => !!file.path)
      .map((file) => ({
        ...slotOfResource(resource),
        sourceName: file.sourceName,
        hash: file.hash,
        provenance: file.info?.provenance
          ? structuredClone(file.info.provenance)
          : undefined,
        previewUrl: file.path,
        entityName: resource.entityName,
        sectionName: resource.sectionLabel,
      })),
  );
}
export function mockPackages(
  command: string,
  args: Record<string, any>,
  workspace: WorkspaceSnapshot,
) {
  const input = args.args || args;
  const current = () => {
    const queue = queues.get(input.queueId);
    if (!queue || queue.owner !== workspace) throw Error("队列不存在");
    return queue.rows;
  };
  let value: unknown;
  if (command === IPC.credential_default_password_get) value = "";
  else if (command === IPC.package_export_candidates)
    value = previewCandidates(workspace);
  else if (command === IPC.package_import_queue_begin) {
    const queueId = crypto.randomUUID();
    queues.set(queueId, { owner: workspace, rows: [] });
    value = { queueId };
  } else if (command === IPC.package_import_queue_add) {
    if (!input.path?.startsWith("preview://samples/"))
      throw Error("请选择预览示例包");
    const rows = current();
    rows.push(
      ...previewCandidates(workspace)
        .slice(0, 6)
        .map((meta) => ({
          id: crypto.randomUUID(),
          meta,
          hash: meta.hash,
          previewUrl: meta.previewUrl,
          status: "duplicate",
        })),
    );
  } else if (command === IPC.package_import_queue_preview)
    value = { files: current() };
  else if (command === IPC.package_import_queue_preview_image) {
    const row = current().find((row) => row.id === input.itemId);
    if (!row) throw Error("候选不存在");
    value = row.previewUrl;
  } else if (command === IPC.package_import_queue_cancel) {
    const queue = queues.get(input.queueId);
    if (queue && queue.owner !== workspace) throw Error("队列不存在");
    queues.delete(input.queueId);
  } else if (command === IPC.images_inspect)
    value = input.paths.map((path: string) => {
      const meta = previewCandidates(workspace).find(
        (file) => file.previewUrl === path,
      );
      if (!meta) throw Error("请从预览资源库选择 PNG");
      return { ...meta, id: path, path, status: "duplicate" };
    });
  else return { handled: false };
  return { handled: true, value: structuredClone(value) };
}

/** 模拟导入只改变当前页应用状态，并释放已提交的临时队列。 */
export function mockPackageCommit(
  args: Record<string, any>,
  workspace: WorkspaceSnapshot,
) {
  const queue = queues.get(args.queueId);
  if (!queue || queue.owner !== workspace) throw Error("队列不存在");
  const rows = queue.rows;
  const selected = rows.filter((row) =>
    args.items.some((item: any) => item.id === row.id),
  );
  for (const row of selected) {
    const item = args.items.find((item: any) => item.id === row.id);
    if (item.applyMode === "applyAll") {
      const resource = workspace.resources.find(
        (r) => r.canonical === row.meta.canonical,
      );
      if (resource) {
        resource.activeHash = row.hash;
        resource.disabled = false;
      }
    }
  }
  queues.delete(args.queueId);
  return selected.length;
}
