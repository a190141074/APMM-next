// 仅浏览器开发传输在空库时提供内存 PNG；正式桌面不调用此模块，也不写入资源库。
import type { ModFile } from "./generated/ModFile";
import type { ResourceRecord } from "./generated/ResourceRecord";
import type { WorkspaceSnapshot } from "./generated/WorkspaceSnapshot";

const samples = [
  {
    hash: "3331bc79d1c1babb8279828322de88fba2cedcc2a4d76f9c46e05e01961eb9a3",
    sourceName: "浏览器示例-蓝色.png",
    path: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEUlEQVR4nGPQqPj/H4QZYAwAWDIKeYCC+K8AAAAASUVORK5CYII=#preview-blue.png",
  },
  {
    hash: "b1d8ee2365c87d719b22407126c1645cb95d20ba124a53e69a8e8e29d50a5423",
    sourceName: "浏览器示例-橙色.png",
    path: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEUlEQVR4nGP4Ok33PwgzwBgAYmQK3QJ6V7YAAAAASUVORK5CYII=#preview-orange.png",
  },
] satisfies ModFile[];

/** 仅当预览没有可读候选时补两张不同 PNG，已有用户候选的对象及身份均保持。 */
export function seedPreviewSamples(
  workspace: WorkspaceSnapshot,
  sourceAvailable = true,
) {
  if (
    workspace.resources.some((resource) =>
      resource.files.some(
        (file) => typeof file.path === "string" && file.path.trim().length > 0,
      ),
    )
  )
    return false;
  const preferred = workspace.resources.find(
    (resource) =>
      resource.category !== "temporary" &&
      resource.canonical &&
      resource.section &&
      resource.applicationSlot,
  );
  const fallback: ResourceRecord = {
    key: "hero_portrait/APMM_BROWSER_PREVIEW_SAMPLE",
    category: "heroes",
    entityId: "browser-preview",
    entityName: "浏览器示例角色",
    nameKnown: true,
    aliases: [],
    section: "hero_portrait",
    sectionLabel: "示例立绘",
    resourceLabel: "浏览器示例图片",
    variantKey: "base",
    variantLabel: "示例",
    variantOrder: 0,
    canonical: "APMM_BROWSER_PREVIEW_SAMPLE",
    groupKey: "heroes/browser-preview",
    fullName: "APMM_BROWSER_PREVIEW_SAMPLE",
    applicationSlot: "APMM_BROWSER_PREVIEW_SAMPLE.png",
    originalUrl: null,
    originalStatus: "missing",
    files: [],
    activeHash: null,
    disabled: false,
  };
  const target = preferred || fallback;
  const seeded = {
    ...target,
    files: structuredClone(samples),
    activeHash: null,
    disabled: false,
  };
  workspace.resources = preferred
    ? workspace.resources.map((resource) =>
        resource === preferred ? seeded : resource,
      )
    : [...workspace.resources, seeded];
  workspace.gameDir ||= "浏览器示例游戏（仅本页内存）";
  workspace.dataDir = sourceAvailable
    ? "浏览器模拟（本地预览无可读 Mod，使用内存示例，刷新后清空）"
    : "浏览器模拟（未读取本地库，使用内存示例，刷新后清空）";
  return true;
}

/** 缺少本地库可进入明确的纯示例；损坏 JSON、异常服务响应等继续暴露原错误。 */
export async function loadPreviewWorkspace(
  response: Response,
  workspace: WorkspaceSnapshot,
) {
  if (response.ok) {
    const snapshot = await response.json();
    if (
      !Array.isArray(snapshot?.resources) ||
      !(snapshot.gameDir === null || typeof snapshot.gameDir === "string") ||
      !snapshot.resources.every(
        (resource: ResourceRecord) =>
          resource &&
          typeof resource.key === "string" &&
          Array.isArray(resource.files),
      )
    )
      throw Error("本地预览工作区数据格式无效");
    workspace.resources = snapshot.resources;
    workspace.gameDir = snapshot.gameDir;
    seedPreviewSamples(workspace);
    return;
  }
  let missing = response.status === 404;
  if (response.status === 500) {
    const detail = await response.text();
    missing =
      /ENOENT|ENOTDIR/.test(detail) && /library\.json|vault/.test(detail);
  }
  if (!missing)
    throw Error("本地预览目录读取失败（HTTP " + response.status + "）");
  workspace.resources = [];
  workspace.gameDir = null;
  seedPreviewSamples(workspace, false);
}
