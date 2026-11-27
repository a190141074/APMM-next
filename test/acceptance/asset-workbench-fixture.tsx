// 仅用于隔离浏览器验收，不进入产品入口或发行包；所有命令只修改本页内存。修改日期：2026-11-27。
import React from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { AssetToolPage } from "../../src-ui/modules/extensions/AssetToolPage";
import { appService } from "../../src-ui/core/services/app";
import {
  assetScopeQueries,
  type AssetQuery,
  type AssetRecord,
  type AssetScope,
} from "../../src-ui/core/domain/assetWorkbench";
import type { TaskSnapshot } from "../../src-ui/core/ipc/generated/TaskSnapshot";
import type { WorkspaceSnapshot } from "../../src-ui/core/ipc/generated/WorkspaceSnapshot";
import "../../src-ui/style.css";
import "../../src-ui/workspace.css";
import "../../src-ui/compact-workspace.css";
import "../../src-ui/interface.css";
import "../../src-ui/settings.css";
import "../../src-ui/scrollbars.css";
import "../../src-ui/appearance.css";

const client = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
});
const items: AssetRecord[] = Array.from({ length: 90 }, (_, index) => ({
  id: `hero-${index}`,
  name: `UT_Hero_Card_${101 + index}`,
  kind: "texture",
  category: "heroes",
  section: "card",
  entityId: String(101 + index),
  entityName: index === 0 ? "角色素材示例" : `角色 ${101 + index}`,
  resourceKey: `card/UT_Hero_Card_${101 + index}`,
  canonical: `UT_Hero_Card_${101 + index}`,
  packageName: "hero_illustrations",
  width: 1520,
  height: 1704,
  status: index % 7 === 0 ? "pending" : "ready",
  imagePath: index % 7 === 0 ? null : "/__assetqa/hero.png",
  sha256: index % 7 === 0 ? null : "fixture-image",
  atlasId: null,
  diagnostic: null,
}));
items.unshift({
  ...items[1],
  id: "card-1",
  name: "UT_HandCard_10007",
  category: "cards",
  section: "hand_card",
  entityId: "10007",
  entityName: "手牌素材示例",
  resourceKey: "hand_card/UT_HandCard_10007",
  canonical: "UT_HandCard_10007",
  imagePath: "/__assetqa/card.png",
  packageName: "hand_cards",
  width: 1040,
  height: 1780,
});
items.push({
  ...items[1],
  id: "ui-1",
  name: "Icon_Select",
  category: "ui",
  section: "ui_sprites",
  entityId: null,
  entityName: null,
  resourceKey: null,
  canonical: null,
  packageName: "BattleInfo",
  imagePath: "/__assetqa/cursor.png",
  atlasId: "atlas-1",
  width: 60,
  height: 60,
  kind: "fgui-sprite",
});
items.push({
  ...items[1],
  id: "atlas-1",
  name: "BattleInfo_atlas0",
  category: "ui",
  section: "ui_atlases",
  entityId: null,
  entityName: null,
  resourceKey: null,
  canonical: null,
  packageName: "BattleInfo",
});
items.push({
  ...items[1],
  id: "unknown-1",
  name: "Future_Texture_1",
  category: "unclassified",
  section: "texture",
  entityId: null,
  entityName: null,
  resourceKey: null,
  canonical: null,
  status: "unsupported",
  imagePath: null,
  diagnostic: "隔离夹具：未知纹理格式，保留条目与来源。",
});
const tasks: TaskSnapshot[] = [];
let scopes: AssetScope[] = [];
let fingerprint = "fixture-catalog-1";
let needsScan = false;
const cold = new URLSearchParams(location.search).get("scopeCold") === "1";
const loaded = new Set(cold ? [] : items.map((row) => row.id));
let coverage = cold ? "none" : "full";
const calls: Array<{ command: string; args: unknown }> = [];
const imageCalls: Array<{ path: string; thumbnail: boolean }> = [];
let failNextExtraction = false;
let failNextExport = false;
let reuseNextExtraction = false;
const taskRequests = new Map<
  string,
  { kind: string; title: string; args: Record<string, unknown> }
>();
const label = (category: string) =>
  ({
    heroes: "角色",
    cards: "卡面",
    ui: "界面素材",
    unclassified: "其他／未分类",
  })[category] || category;
const matches = (row: AssetRecord, query: AssetQuery) =>
  (!query.category || row.category === query.category) &&
  (!query.sections?.length || query.sections.includes(row.section)) &&
  (!query.entityIds?.length || query.entityIds.includes(row.entityId || "")) &&
  (!query.ids?.length || query.ids.includes(row.id)) &&
  (!query.status || row.status === query.status) &&
  (!query.search ||
    `${row.name} ${row.entityName} ${row.entityId}`
      .toLowerCase()
      .includes(query.search.toLowerCase()));
const resolve = (ranges: AssetScope[], ids: string[]) => ({
  catalogFingerprint: fingerprint,
  ids: items
    .filter(
      (row) =>
        ids.includes(row.id) ||
        ranges.some((scope) =>
          assetScopeQueries(scope).some((query) => matches(row, query)),
        ),
    )
    .map((row) => row.id),
});
function facets() {
  const categories = [...new Set(items.map((row) => row.category))].map(
    (key) => ({
      key,
      label: label(key),
      count: items.filter((row) => loaded.has(row.id) && row.category === key).length,
    }),
  );
  const sections = [...new Set(items.map((row) => row.section))].map((key) => ({
    key,
    label:
      {
        card: "大立绘",
        hand_card: "手牌",
        ui_sprites: "图集素材",
        ui_atlases: "整图集",
        texture: "其他纹理",
      }[key] || key,
    category: items.find((row) => row.section === key)!.category,
    count: items.filter((row) => loaded.has(row.id) && row.section === key).length,
  }));
  const entities = items
    .filter((row) => row.entityId)
    .map((row) => ({
      id: row.entityId!,
      name: row.entityName!,
      category: row.category,
      count: loaded.has(row.id) ? 1 : 0,
    }));
  return { categories, sections, entities };
}
appService.native = true;
appService.snapshot = async () =>
  ({
    revision: 1,
    version: "0.4.19",
    dataDir: "隔离浏览器夹具",
    gameDir: "只读样本",
    resources: [],
    settings: {},
    migrated: true,
  }) as unknown as WorkspaceSnapshot;
appService.tasks = async () => structuredClone(tasks);
appService.listenTasks = async () => () => {};
appService.listenWorkspace = async () => () => {};
appService.listenWorkspaceDelta = async () => () => {};
const originalImageUrl = appService.image;
appService.image = (path, thumbnail = false, revision) => {
  if (path) imageCalls.push({ path, thumbnail });
  const url = originalImageUrl(path, thumbnail, revision);
  return url
    ? `${url}${url.includes("?") ? "&" : "?"}assetView=${thumbnail ? "thumbnail" : "full"}`
    : url;
};
appService.command = async (
  command: string,
  args: Record<string, unknown> = {},
) => {
  calls.push({ command, args });
  if (command === "auxiliary_status")
    return { installed: true, version: "0.1.4" } as any;
  if (command === "asset_workbench_check")
    return { supported: true, scopedExtraction: true, needsScan, sourceVersion: "3.3.0" } as any;
  if (command === "task_retry") {
    const previous = tasks.find((task) => task.id === args.id)!;
    const request = taskRequests.get(previous.id)!;
    const failedIds = (previous.result as { failedIds?: string[] } | null)
      ?.failedIds;
    return (await appService.task(request.kind, request.title, {
      ...request.args,
      ...(failedIds?.length ? { ids: failedIds } : {}),
    })) as any;
  }
  if (command === "asset_workbench_scopes") {
    if (args.scopes) scopes = structuredClone(args.scopes as AssetScope[]);
    return scopes as any;
  }
  if (command === "asset_workbench_resolve")
    return resolve(args.scopes as AssetScope[], args.ids as string[]) as any;
  if (command === "asset_workbench_query") {
    const query = args.query as AssetQuery;
    const rows = items.filter((row) => loaded.has(row.id) && matches(row, query));
    return {
      items: rows.slice(
        query.offset || 0,
        (query.offset || 0) + (query.limit || 72),
      ),
      total: rows.length,
      catalogFingerprint: fingerprint,
      sourceVersion: "3.3.0",
      scannedAt: coverage === "none" ? 0 : 1,
      coverage,
      needsScan,
      warnings: [],
      facets: facets(),
    } as any;
  }
  throw new Error(`夹具不支持命令 ${command}`);
};
appService.chooseDirectory = async () => "B:/isolated-asset-export";
appService.cancel = async (id: string) => {
  const task = tasks.find((item) => item.id === id)!;
  task.status = "cancelled";
  task.message = "隔离夹具任务已取消";
  task.canCancel = false;
  task.revision++;
  await client.invalidateQueries();
};
appService.task = async (kind, title, args = {}) => {
  calls.push({ command: `task:${kind}`, args });
  const id = crypto.randomUUID();
  taskRequests.set(id, { kind, title, args: structuredClone(args) });
  const task: TaskSnapshot = {
    id,
    kind,
    title,
    status: "running",
    phase: "fixture",
    message: "隔离夹具任务进行中",
    done: 1,
    total: 3,
    speed: null,
    revision: 1,
    canCancel: true,
    canRetry: false,
    result: null,
  };
  tasks.push(task);
  setTimeout(async () => {
    if (task.status !== "running") return;
    if (args.command === "prepare-selection" || args.command === "extract-scope") {
      const matched = items.filter((row) => (args.queries as AssetQuery[]).some((query) => matches(row, query)) && !(args.excludedIds as string[] | undefined)?.includes(row.id));
      for (const row of matched) loaded.add(row.id);
      coverage = "scoped";
      if (args.command === "extract-scope") args.ids = matched.map((row) => row.id);
    }
    if (
      ((args.command === "extract-selection" || args.command === "extract-scope") &&
        failNextExtraction) ||
      (kind === "aux-export" && failNextExport)
    ) {
      failNextExtraction = false;
      failNextExport = false;
      const failedId = (args.ids as string[])[0];
      task.status = "failed";
      task.message = "隔离夹具：部分图片失败";
      task.canCancel = false;
      task.canRetry = true;
      task.revision++;
      task.result = {
        status: "partial",
        failedIds: [failedId],
        errors: [
          {
            id: failedId,
            name: failedId,
            message: "隔离夹具：可重试的解码失败",
          },
        ],
      };
      await client.invalidateQueries();
      return;
    }
    if (args.command === "scan") {
      needsScan = false;
      fingerprint = "fixture-catalog-2";
      coverage = "full";
      for (const row of items) loaded.add(row.id);
    }
    for (const row of items.filter((row) =>
      (args.ids as string[] | undefined)?.includes(row.id),
    )) {
      if (reuseNextExtraction) continue;
      row.status = "ready";
      row.imagePath = "/__assetqa/hero.png";
      row.sha256 = "fixture-extracted";
    }
    reuseNextExtraction = false;
    task.status = "completed";
    task.message = "隔离夹具任务完成";
    task.done = 3;
    task.canCancel = false;
    task.revision++;
    task.result = { status: "ok" };
    await client.invalidateQueries();
  }, 2500);
  await client.invalidateQueries({ queryKey: ["tasks"] });
  return id;
};
(window as any).__assetQa = {
  calls,
  imageCalls,
  items,
  tasks,
  scopes: () => scopes,
  client,
  failNextExtraction: () => {
    failNextExtraction = true;
  },
  failNextExport: () => {
    failNextExport = true;
  },
  reuseNextExtraction: () => {
    reuseNextExtraction = true;
  },
};
document.documentElement.dataset.theme = "light";
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-icon">
            <img src="/logo.svg" />
          </div>
          <strong>APMM</strong>
        </div>
        <div style={{ padding: 16, color: "var(--muted)", lineHeight: 2.5 }}>
          资源库
          <br />
          角色
          <br />
          卡面
          <br />
          怪物
          <br />
          装扮
          <hr />
          扩展插件
          <br />
          <strong style={{ color: "var(--accent)" }}>APMM 资产工具</strong>
        </div>
      </aside>
      <div className="workspace">
        <div className="titlebar">
          隔离界面夹具 · 不读写游戏 · 不代表原生提取验收
        </div>
        <header className="workspace-header">工作区 / APMM 资产工具</header>
        <main className="main-content">
          <AssetToolPage onOpenMarket={() => undefined} />
        </main>
        <footer className="statusbar">图片资产工作台 · 界面验收</footer>
      </div>
    </div>
  </QueryClientProvider>,
);
