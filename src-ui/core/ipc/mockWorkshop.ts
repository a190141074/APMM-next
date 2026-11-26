// 工坊示例只引用当前页已有图片和候选，获取与移除仅修改浏览器内存状态。
import { IPC } from "./commands";
import type { WorkspaceSnapshot } from "./generated/WorkspaceSnapshot";
import type { ListedWork } from "./generated/ListedWork";
import type { InstallPlan } from "./generated/InstallPlan";
import type { WorkFile } from "./generated/WorkFile";

type PreviewCatalog = { rows: ListedWork[]; images: Map<string, string> };
const catalogs = new WeakMap<WorkspaceSnapshot, PreviewCatalog>();
export const MOCK_WORKSHOP_TASK_KINDS = [
  "workshop-install",
  "workshop-uninstall",
];

function catalog(workspace: WorkspaceSnapshot) {
  let state = catalogs.get(workspace);
  if (state) return state;
  const sources = workspace.resources
    .filter((resource) => resource.files.some((file) => file.path))
    .slice(0, 2);
  const images = new Map<string, string>();
  const files: WorkFile[] = sources.flatMap((resource, slot) =>
    resource.files
      .filter((file) => file.path)
      .slice(0, 2)
      .map((file, index) => {
        const name = `sample-${slot}-${index}.png`;
        images.set(name, file.path);
        return {
          name,
          sourceName: file.sourceName,
          canonical: resource.canonical,
          partId: "preview-part",
          sha256: file.hash,
          bytes: 0,
          resource: {
            category: resource.category,
            categoryName: resource.category,
            entityId: resource.entityId,
            entityName: resource.entityName,
            sectionKey: resource.section,
            sectionName: resource.sectionLabel,
            canonical: resource.canonical,
            resourceName: resource.resourceLabel,
          },
        };
      }),
  );
  const cover = files[0]?.name || "cover.svg";
  if (!files.length) images.set(cover, "/logo.svg");
  const rows: ListedWork[] = ["未获取", "有更新", "已获取"].map(
    (label, index) => ({
      work: {
        id: `preview-work-${index + 1}`,
        publishedId: null,
        title: `示例作品 · ${label}`,
        description: "用于批注工坊卡片、详情、图片和获取确认流程。",
        readme:
          "浏览器模拟：图片引用当前资源库，只改变当前页状态。\n关闭或刷新页面后清空，不下载作品或写入本地文件。",
        parts: [
          {
            id: "preview-part",
            title: "示例内容",
            description: "当前页资源候选",
            parentId: "",
          },
        ],
        images: files.slice(0, 2),
        category: "预览示例",
        tags: [{ name: "浏览器模拟", highlight: true }],
        author: "示例作者",
        artist: "",
        authorUrls: [],
        artistUrls: [],
        sourceUrl: "",
        gameVersion: "预览示例",
        changeNote: "可体验加入、更新、取消和移除流程。",
        updatedAt: 1795680000 + index,
        revision: 2,
        previews: files.map((file) => file.name),
        history: [
          {
            version: "1.0.0",
            publishedAt: 1795593600,
            changeNote: "示例初始版本",
          },
        ],
        version: "1.1.0",
        cover,
        archive: "preview://workshop/sample.zip",
        sha256: "0".repeat(64),
        bytes: 0,
        files,
        coverDataUrl: null,
      },
      installedVersion: index === 0 ? null : index === 1 ? "1.0.0" : "1.1.0",
      locallyModified: false,
      updateAvailable: index === 1,
    }),
  );
  state = { rows, images };
  catalogs.set(workspace, state);
  return state;
}

function find(workspace: WorkspaceSnapshot, id: string) {
  const row = catalog(workspace).rows.find((item) => item.work.id === id);
  if (!row) throw Error("示例作品不存在");
  return row;
}
function resourceFor(workspace: WorkspaceSnapshot, file: WorkFile) {
  return workspace.resources.find(
    (resource) =>
      resource.canonical === file.canonical &&
      resource.entityId === file.resource?.entityId &&
      resource.section === file.resource?.sectionKey,
  );
}
function planFor(workspace: WorkspaceSnapshot, id: string): InstallPlan {
  const { work } = find(workspace, id);
  const entries = work.files.map((file) => {
    const resource = resourceFor(workspace, file);
    return {
      name: file.name,
      sourceName: file.sourceName,
      canonical: file.canonical,
      sha256: file.sha256,
      currentHash: resource?.activeHash || null,
      duplicate: !!resource?.files.some(
        (candidate) => candidate.hash === file.sha256,
      ),
      disabled: resource?.disabled || false,
      gameHashes: resource?.activeHash ? [resource.activeHash] : [],
    };
  });
  return {
    work,
    workFingerprint: JSON.stringify(work),
    localFingerprint: JSON.stringify(entries),
    canApply: !!workspace.gameDir && entries.length > 0,
    entries,
  };
}

/** 目录及预检使用真实界面契约，返回副本防止视图直接修改示例状态。 */
export function mockWorkshop(
  command: string,
  args: Record<string, any>,
  workspace: WorkspaceSnapshot,
) {
  if (command === IPC.workshop_list)
    return {
      handled: true,
      value: structuredClone({
        available: true,
        status: "ready",
        message: "浏览器模拟：仅当前页生效",
        works: catalog(workspace).rows,
      }),
    };
  if (command === IPC.workshop_image) {
    const row = find(workspace, args.id);
    if (![row.work.cover, ...row.work.previews].includes(args.name))
      throw Error("示例图片不存在");
    return {
      handled: true,
      value: catalog(workspace).images.get(args.name) || "/logo.svg",
    };
  }
  if (command === IPC.workshop_preflight)
    return {
      handled: true,
      value: structuredClone(planFor(workspace, args.id)),
    };
  return { handled: false };
}

/** 提交在中央模拟队列的最终取消检查后同步完成，过期预检和同槽多选整组拒绝。 */
export function commitMockWorkshopTask(
  kind: string,
  args: Record<string, any>,
  workspace: WorkspaceSnapshot,
) {
  const row = find(workspace, args.id);
  if (kind === "workshop-uninstall") {
    row.installedVersion = null;
    row.updateAvailable = false;
    return {
      removed: 0,
      preserved: row.work.files.length,
      message: "模拟移除作品记录，保留当前页已有资源",
    };
  }
  const plan = planFor(workspace, args.id);
  if (
    args.workFingerprint !== plan.workFingerprint ||
    args.localFingerprint !== plan.localFingerprint
  )
    throw Error("预览状态已变化，请重新获取作品预检");
  const selected = (args.applyFiles || []) as string[];
  const files = selected.map((name) => {
    const file = row.work.files.find((item) => item.name === name);
    if (!file) throw Error("所选示例候选不存在");
    const resource = resourceFor(workspace, file);
    if (
      !plan.canApply ||
      !resource ||
      resource.disabled ||
      !resource.files.some((candidate) => candidate.hash === file.sha256)
    )
      throw Error("所选示例候选不可应用");
    return { file, resource };
  });
  if (new Set(files.map(({ resource }) => resource.key)).size !== files.length)
    throw Error("同一槽位只能应用一个候选");
  for (const { file, resource } of files) resource.activeHash = file.sha256;
  row.installedVersion = row.work.version;
  row.updateAvailable = false;
  row.locallyModified = false;
  return {
    files: row.work.files.length,
    applied: files.length,
    simulated: true,
  };
}
