// Modified by OpenAI - 2026-12-10
import { useState, useEffect, useMemo, useRef } from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  ListTodo,
  Search,
  PanelLeftClose,
  PanelLeftOpen,
  Minus,
  Square,
  X,
  Sun,
  Moon,
  Upload,
  Info,
  Download,
  LoaderCircle,
} from "lucide-react";
import {
  useWorkspace,
  useTasks,
  useActions,
  useBackend,
  useNativeWindow,
} from "../hooks/useApp";
import {
  errorText,
  labels,
  type Route,
  type SearchMode,
} from "../core/domain/resources";
import {
  isExtensionRoute,
  type ExtensionRoute,
} from "../core/domain/extensionSurfaces";
import { useExtensionSurfaces } from "../hooks/useExtensionSurfaces";
import { ExtensionPageView } from "../modules/extensions/ExtensionPageView";
import { SidebarNavigation, navigationGroups } from "./SidebarNavigation";
import { CosmeticsPage } from "../modules/cosmetics/CosmeticsPage";
import { CosmeticDragLayer } from "../modules/cosmetics/CosmeticDragLayer";
import {
  boardForResource,
  type CosmeticBoardKey,
} from "../core/domain/cosmeticBoards";
import { useCosmeticShortcuts } from "../hooks/useCosmeticShortcuts";
import { useCosmeticShortcutDrag } from "../hooks/useCosmeticShortcutDrag";
import { Loading, Badge } from "../shared/Ui";
import { ResourceSearch } from "../modules/ResourceSearch";
import { DirectorySyncIndicator } from "../modules/DirectorySyncIndicator";
import { version as appVersion } from "../../package.json";
import { OverviewPage } from "../modules/OverviewPage";
import { ApxPage } from "../modules/ApxPage";
import { ResourcePage } from "../modules/ResourcePage";
import { PresetsPage } from "../modules/PresetsPage";
import { SettingsPage } from "../modules/SettingsPage";
import { PluginMarketPage } from "../modules/PluginMarketPage";
import { WorkshopPage } from "../modules/WorkshopPage";
import { ChangelogDialog } from "../modules/ChangelogDialog";
import { AuthorPage } from "../modules/AuthorPage";
import { PackageDialog } from "../modules/PackageDialog";
import { PackageMenu } from "./PackageMenu";
import { TaskPopover } from "../modules/TaskPopover";
// 修改于 2026-11-28：任务完整页和小窗共享快照，旧库提醒不再占用全局顶部空间。
import { TaskPage } from "../modules/TaskPage";
import { useStartup } from "../hooks/useStartup";
import { useTaskAttention } from "../hooks/useTaskAttention";
import { useUpdateFeedback } from "../hooks/useUpdateFeedback";
import { activeTask } from "../core/domain/tasks";
import { WelcomeDialog } from "../modules/WelcomeDialog";
import {
  MigrationTaskNotice,
  useMigrationStatus,
} from "../modules/LegacyMigrationNotice";
import { useAppearance } from "../hooks/useAppearance";
import { usePageNavigation } from "../hooks/usePageNavigation";
import { usePageReveal } from "../hooks/usePageReveal";
import { useResourceDrop } from "../hooks/useResourceDrop";
import { DropImportDialog } from "../modules/DropImportDialog";
import { PreviewDownloadPrompt } from "../modules/PreviewDownloadPrompt";
import { DebugPage } from "../modules/DebugPage";
import { useAssetWorkbenchNavigation } from "../hooks/useAssetWorkbenchNavigation";
import { IPC } from "../core/ipc/commands";
import { installSoftwareUpdate } from "../core/services/softwareUpdate";
import {
  PLUGIN_STATUS_KEYS,
  queuePluginArchive,
} from "../core/services/pluginMarket";
type AppRoute = Route | ExtensionRoute;
export function App() {
  const queryClient = useQueryClient();
  const workspace = useWorkspace();
  const migrationStatus = useMigrationStatus(workspace.data?.revision ?? 0);
  const tasks = useTasks(true);
  const { api, act, notice, setNotice } = useActions();
  const nativeWindow = useNativeWindow();
  const surfaces = useExtensionSurfaces();
  const routeOrder = useMemo<AppRoute[]>(
    () => [
      ...navigationGroups.flatMap((g) => g.items.map(([key]) => key)),
      "chips",
      "lands",
      "cursors",
      "dice",
      "items",
      "maps",
      ...surfaces.sidebar.map((page) => page.key),
    ],
    [surfaces.sidebar],
  );
  const { route, target, setRoute, pageRef } = usePageNavigation<AppRoute>(
    routeOrder,
    "overview",
  );
  usePageReveal(pageRef, route);
  const [collapsed, setCollapsed] = useState(false);
  const [updatePhase, setUpdatePhase] = useState<
    "downloading" | "installing" | null
  >(null);
  const updateInstallInFlight = useRef(false);
  const [resourceIndexStarting, setResourceIndexStarting] = useState(false);
  const [changelogOpen, setChangelogOpen] = useState(false);
  const [settingsCategory, setSettingsCategory] = useState<string>();
  const [resourceResetToken, setResourceResetToken] = useState(0);
  const [cosmeticBoard, setCosmeticBoard] = useState<CosmeticBoardKey>();
  const cosmeticShortcuts = useCosmeticShortcuts();
  const authorMode = workspace.data?.settings.authorMode || false;
  const displayedVersion = workspace.data?.version || appVersion;
  const activeExtension = isExtensionRoute(route)
    ? surfaces.sidebar.find((page) => page.key === route)
    : undefined;
  useEffect(() => {
    if (
      isExtensionRoute(target) &&
      !surfaces.sidebar.some((page) => page.key === target)
    )
      setRoute("auxiliary");
  }, [target, surfaces.sidebar, setRoute]);
  useEffect(() => {
    if (target !== "debug") return;
    const preview = surfaces.sidebar.find(
      (page) => page.renderer === "ui-preview",
    );
    if (preview) setRoute(preview.key);
  }, [target, surfaces.sidebar, setRoute]);
  useEffect(() => {
    if (!authorMode && target === "author") setRoute("workshop");
  }, [authorMode, target]);
  const [tasksOpen, setTasksOpen] = useState(false);
  const [searches, setSearches] = useState<Record<string, string>>({});
  const searchKey =
    route === "cosmetics" ? `cosmetics:${cosmeticBoard || "all"}` : route;
  const search = searches[searchKey] || "";
  const setSearch = (value: string) =>
    setSearches((previous) => ({ ...previous, [searchKey]: value }));
  const {
    availableVersion,
    dismissUpdate,
    availableResourceRevision,
    dismissResourceUpdate,
    updateResourceIndex,
    updatingResourceIndex,
  } = useStartup(workspace.data);
  const updateCheck = useBackend<{ available: boolean; latestVersion: string }>(
    IPC.update_check,
  );
  const viewingTasks = tasksOpen || route === "tasks";
  const updateFeedback = useUpdateFeedback(
    workspace.data?.dataDir,
    viewingTasks,
  );
  const unreadTasks = useTaskAttention(
    tasks.data,
    viewingTasks,
    workspace.data?.dataDir,
    tasks.initialTerminalIds,
  );
  const {
    mode: theme,
    setMode: setTheme,
    error: appearanceError,
  } = useAppearance();
  const [pkg, setPkg] = useState<"import" | "export" | null>(null);
  const [importKind, setImportKind] = useState<"images" | "packages" | "all">(
    "all",
  );
  const [searchMode, setSearchMode] = useState<SearchMode>("smart");
  const [focusKey, setFocusKey] = useState<string>();
  // 2026-11-26：资产工具与资源页复用真实资源身份进行双向定位。
  useAssetWorkbenchNavigation({
    surfaces: surfaces.sidebar,
    resources: workspace.data?.resources || [],
    setRoute,
    setCosmeticBoard,
    setFocusKey,
    setSearches,
    setNotice,
  });
  useEffect(() => {
    if (workspace.data?.settings.searchMode)
      setSearchMode(
        workspace.data.settings.searchMode === "id" ? "id" : "smart",
      );
  }, [workspace.data?.settings.searchMode]);
  const [drop, setDrop] = useState<string[]>([]);
  const [packagePicking, setPackagePicking] = useState(false);
  const [welcomeOpen, setWelcomeOpen] = useState<boolean | null>(() =>
    api.native && localStorage.getItem("apmm.welcomed") !== "true"
      ? null
      : false,
  );
  useEffect(() => {
    if (welcomeOpen !== null || !workspace.data || !migrationStatus.isSuccess)
      return;
    // 只用启动时的工作区决定是否欢迎新用户，删空候选后仍属于已使用过的库。
    const existingLibrary =
      workspace.data.migrated ||
      workspace.data.resources.some((resource) => resource.files.length > 0);
    if (existingLibrary) localStorage.setItem("apmm.welcomed", "true");
    setWelcomeOpen(
      !existingLibrary && migrationStatus.data.sources.length === 0,
    );
  }, [
    welcomeOpen,
    workspace.data,
    migrationStatus.isSuccess,
    migrationStatus.data,
  ]);
  const [unknownDrop, setUnknownDrop] = useState<{
    paths: string[];
    packages: string[];
  } | null>(null);
  const openDroppedPackages = (paths: string[]) => {
    setImportKind("packages");
    setDrop(paths);
    setPkg("import");
  };
  const onPluginArchives = async (paths: string[]) => {
    const messages: string[] = [];
    for (const path of paths) {
      try {
        const result = await queuePluginArchive(path, api);
        const name =
          result.id === "asset-tool" ? "APMM 资产工具" : "游戏 UI 预览";
        messages.push(name + " v" + result.version + " 已识别并加入后台任务");
      } catch (error) {
        messages.push(errorText(error));
      }
    }
    if (messages.some((message) => message.includes("已识别并加入后台任务"))) {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["tasks"] }),
        ...PLUGIN_STATUS_KEYS.map((key) =>
          queryClient.invalidateQueries({ queryKey: [key] }),
        ),
      ]);
    }
    setNotice(messages.join("；"));
  };
  const { feedback: dropFeedback, importing: dropBusy } = useResourceDrop({
    resources: workspace.data?.resources || [],
    catalog: workspace.data?.catalog,
    route,
    blocked: !!pkg || !!unknownDrop,
    onUnknown: (paths, packages) => setUnknownDrop({ paths, packages }),
    onPackages: openDroppedPackages,
    onPluginArchives,
    notice: setNotice,
  });
  const cosmeticDrag = useCosmeticShortcutDrag({
    onDrop: cosmeticShortcuts.pin,
    blocked: !!pkg || !!unknownDrop || dropBusy || !!dropFeedback,
    resetKey: `${target}:${cosmeticBoard || "all"}`,
  });
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(""), 6500);
    return () => clearTimeout(t);
  }, [notice, setNotice]);
  const running = tasks.data?.filter(activeTask).length || 0;
  const navigate = (next: AppRoute, nextSettingsCategory?: string) => {
    if (next === "cosmetics") setCosmeticBoard(undefined);
    setFocusKey(undefined);
    setSettingsCategory(next === "settings" ? nextSettingsCategory : undefined);
    if (next === target && next !== "overview") {
      setResourceResetToken((value) => value + 1);
    }
    setRoute(next);
  };
  const openCosmeticBoard = (next?: CosmeticBoardKey) => {
    setFocusKey(undefined);
    setCosmeticBoard(next);
    if (target === "cosmetics" && next === cosmeticBoard)
      setResourceResetToken((value) => value + 1);
    setRoute("cosmetics");
  };
  const migrationCount =
    migrationStatus.data?.sources.filter((source) => source.newMods > 0)
      .length || 0;
  const attentionCount =
    migrationCount +
    unreadTasks +
    updateFeedback.filter((entry) => !entry.read).length;
  const taskPanel = {
    tasks: tasks.data || [],
    loading: tasks.isPending,
    error: tasks.error,
    onRefresh: () => void tasks.refetch(),
    updateFeedback,
    reminders: migrationCount > 0 && (
      <MigrationTaskNotice
        status={migrationStatus.data}
        onReview={() => {
          setTasksOpen(false);
          navigate("settings", "directories");
        }}
      />
    ),
  };
  return (
    <div
      className={`app ${collapsed ? "collapsed" : ""} ${dropFeedback ? "resource-drop-active" : ""}`}
    >
      {dropFeedback && (
        <div className="resource-drop-hint" role="status">
          {dropFeedback.message}
        </div>
      )}
      <aside className="sidebar">
        <div
          className="brand"
          onMouseDown={(e) => {
            if (e.buttons === 1) void nativeWindow("startDragging");
          }}
        >
          <div className="brand-icon">
            <img src="/logo.svg" alt="APMM" />
          </div>
          {!collapsed && (
            <div>
              <strong>APMM</strong>
              <small>Astral Party Mod Manager</small>
            </div>
          )}
        </div>
        <SidebarNavigation
          target={target}
          collapsed={collapsed}
          authorMode={authorMode}
          extensions={surfaces.sidebar}
          onNavigate={navigate}
          shortcuts={cosmeticShortcuts.shortcuts}
          selectedBoard={cosmeticBoard}
          drag={cosmeticDrag.drag}
          onCosmeticSelect={openCosmeticBoard}
          onShortcutRemove={cosmeticShortcuts.remove}
          onDragStart={cosmeticDrag.start}
          consumeClick={cosmeticDrag.consumeClick}
        />
        <div className="sidebar-bottom">
          <button
            className="icon-button"
            aria-label="折叠导航"
            onClick={() => setCollapsed(!collapsed)}
          >
            {collapsed ? (
              <PanelLeftOpen size={18} />
            ) : (
              <PanelLeftClose size={18} />
            )}
          </button>
          {!collapsed && (
            <button
              type="button"
              className="version-changelog-button"
              aria-label={"查看更新日志，当前版本 " + displayedVersion}
              onClick={() => setChangelogOpen(true)}
            >
              v{displayedVersion}
            </button>
          )}
        </div>
      </aside>
      <div className="workspace">
        <div className="titlebar">
          <div
            className="titlebar-drag"
            onMouseDown={() => void nativeWindow("startDragging")}
          >
            <span className="status-dot" />
            本地 Mod 工作区
          </div>
          <TaskPopover
            open={tasksOpen}
            onOpenChange={setTasksOpen}
            {...taskPanel}
            onExpand={() => {
              setTasksOpen(false);
              navigate("tasks");
            }}
            attentionCount={attentionCount}
          />
          <button
            className="icon-button"
            title="切换主题"
            onClick={() =>
              setTheme(
                document.documentElement.dataset.theme === "dark"
                  ? "light"
                  : "dark",
              )
            }
          >
            <Sun size={16} />
          </button>
          <button
            className="window-button"
            aria-label="最小化"
            onClick={() => void nativeWindow("minimize")}
          >
            <Minus size={14} />
          </button>
          <button
            className="window-button"
            aria-label="最大化"
            onClick={() => void nativeWindow("toggleMaximize")}
          >
            <Square size={12} />
          </button>
          <button
            className="window-button close"
            aria-label="关闭"
            onClick={() => {
              if (running) {
                setTasksOpen(true);
                setNotice(
                  "仍有任务进行中，请在右上角任务进程中等待完成或取消任务。",
                );
                return;
              }
              void nativeWindow("close");
            }}
          >
            <X size={16} />
          </button>
        </div>
        <header className="workspace-header">
          <div className="breadcrumb">
            工作区 <span>/</span>{" "}
            <strong>
              {isExtensionRoute(route)
                ? activeExtension?.title || "插件页面"
                : labels[route]}
            </strong>
          </div>
          <DirectorySyncIndicator />
          <ResourceSearch
            value={search}
            onChange={setSearch}
            mode={searchMode}
            onMode={(m) => {
              setSearchMode(m);
              void act(() => api.settings({ searchMode: m }), "搜索模式已保存");
            }}
            rows={workspace.data?.resources || []}
            onSelect={(r) => {
              const board = boardForResource(r);
              const destination = board ? `cosmetics:${board.key}` : r.category;
              // 明确选中的搜索结果接续当前查询，避免目的板块的旧查询遮挡所选资源。
              setSearches((previous) => ({
                ...previous,
                [destination]: search,
              }));
              if (board) {
                setCosmeticBoard(board.key);
                setRoute("cosmetics");
              } else setRoute(r.category as Route);
              setFocusKey(r.key);
            }}
          />
          <PackageMenu
            disabled={dropBusy || packagePicking}
            onError={setNotice}
            onPickingChange={setPackagePicking}
            onSelect={(choice, paths) => {
              if (choice === "export") {
                setPkg("export");
                return;
              }
              setImportKind(choice);
              setDrop(paths);
              setPkg("import");
            }}
          />
        </header>
        <main className="main-content" ref={pageRef} data-route={route}>
          {!api.native && workspace.data?.dataDir.includes("内存示例") && (
            <p className="plugin-market-notice" role="status">
              {workspace.data.dataDir}。示例图片可用于标注，操作不会写入本地库。
            </p>
          )}
          {workspace.isPending ? (
            <Loading />
          ) : workspace.error ? (
            <div className="empty">
              <h2>无法读取工作区</h2>
              <p>{String(workspace.error)}</p>
              <button
                className="button"
                onClick={() => void workspace.refetch()}
              >
                重试
              </button>
            </div>
          ) : (
            workspace.data && (
              <>
                {route === "overview" ? (
                  <OverviewPage
                    snapshot={workspace.data}
                    running={running}
                    native={api.native}
                    navigate={navigate}
                  />
                ) : route === "tasks" ? (
                  <TaskPage {...taskPanel} />
                ) : route === "presets" ? (
                  <PresetsPage snapshot={workspace.data} />
                ) : route === "settings" ? (
                  <SettingsPage
                    key={`${settingsCategory || "default"}-${resourceResetToken}`}
                    snapshot={workspace.data}
                    initialCategory={settingsCategory}
                    onPresets={() => navigate("presets")}
                    extensionSettings={surfaces.settings}
                  />
                ) : isExtensionRoute(route) ? (
                  activeExtension ? (
                    <ExtensionPageView
                      key={activeExtension.instance}
                      surface={activeExtension}
                      onOpenMarket={() => navigate("auxiliary")}
                    />
                  ) : null
                ) : route === "debug" ? (
                  <DebugPage onOpenMarket={() => navigate("auxiliary")} />
                ) : route === "apx" ? (
                  <ApxPage />
                ) : route === "workshop" ? (
                  <WorkshopPage
                    onImport={() => {
                      if (dropBusy) return;
                      setImportKind("packages");
                      setPkg("import");
                    }}
                  />
                ) : route === "author" ? (
                  <AuthorPage />
                ) : route === "auxiliary" ? (
                  <PluginMarketPage />
                ) : route === "cosmetics" ? (
                  <CosmeticsPage
                    board={cosmeticBoard}
                    onBoardChange={openCosmeticBoard}
                    resources={workspace.data.resources}
                    search={search}
                    searchMode={searchMode}
                    onSearchClear={() => setSearch("")}
                    focusKey={focusKey}
                    onFocusClear={() => setFocusKey(undefined)}
                    resetToken={resourceResetToken}
                    shortcuts={cosmeticShortcuts.shortcuts}
                    onPin={cosmeticShortcuts.pin}
                    onDragStart={cosmeticDrag.start}
                    consumeClick={cosmeticDrag.consumeClick}
                  />
                ) : (
                  <ResourcePage
                    key={route}
                    route={route}
                    search={search}
                    onSearchClear={() => setSearch("")}
                    searchMode={searchMode}
                    focusKey={focusKey}
                    onFocusClear={() => setFocusKey(undefined)}
                    resetToken={resourceResetToken}
                    resources={workspace.data.resources}
                  />
                )}
              </>
            )
          )}
        </main>
        <footer className="statusbar">
          <span>
            <i className="status-dot" />
            {workspace.data?.gameDir ? "游戏目录已连接" : "尚未连接游戏目录"}
          </span>
          <span>{workspace.data?.resources.length || 0} 个资源槽位</span>
          <button onClick={() => setTasksOpen(true)}>
            {[
              running ? `${running} 个任务进行中` : "",
              attentionCount ? `${attentionCount} 项提醒` : "",
            ]
              .filter(Boolean)
              .join(" · ") || "工作区已就绪"}{" "}
            <ListTodo size={13} />
          </button>
        </footer>
      </div>
      {unknownDrop && (
        <DropImportDialog
          paths={unknownDrop.paths}
          hasPackages={unknownDrop.packages.length > 0}
          onClose={() => {
            const packages = unknownDrop.packages;
            setUnknownDrop(null);
            if (packages.length) openDroppedPackages(packages);
          }}
        />
      )}
      {pkg && (
        <PackageDialog
          mode={pkg}
          importKind={importKind}
          initialPaths={drop}
          onClose={() => {
            setPkg(null);
            setDrop([]);
          }}
        />
      )}
      {welcomeOpen && workspace.data && (
        <WelcomeDialog
          dataDir={workspace.data.dataDir}
          onClose={() => {
            localStorage.setItem("apmm.welcomed", "true");
            setWelcomeOpen(false);
          }}
        />
      )}
      {api.native &&
        workspace.data &&
        migrationStatus.isSuccess &&
        welcomeOpen === false && (
          <PreviewDownloadPrompt
            enabled={workspace.data.settings.previewDownloadPrompt !== false}
          />
        )}
      {availableResourceRevision && !availableVersion && (
        <div className="update-reminder" role="status">
          <Info size={16} />
          <span>资源索引可更新到 {availableResourceRevision}</span>
          <button
            className="button primary"
            disabled={updatingResourceIndex || resourceIndexStarting}
            onClick={() => {
              if (updatingResourceIndex || resourceIndexStarting) return;
              setResourceIndexStarting(true);
              void act(updateResourceIndex, "资源索引更新已加入任务中心", {
                refresh: "tasks",
              }).finally(() => setResourceIndexStarting(false));
            }}
          >
            {updatingResourceIndex ? "正在更新…" : "立即更新"}
          </button>
          <button
            className="text-button"
            onClick={() => {
              navigate("settings", "updates");
              dismissResourceUpdate();
            }}
          >
            查看详情
          </button>
          <button
            className="icon-button"
            aria-label="关闭索引更新提醒"
            onClick={dismissResourceUpdate}
          >
            <X size={14} />
          </button>
        </div>
      )}
      {availableVersion && (
        <div className="update-reminder" role="status">
          <Info size={16} />
          <span>发现 APMM {availableVersion}</span>
          <button
            className="button primary"
            aria-busy={updatePhase !== null}
            disabled={
              updateInstallInFlight.current ||
              updatePhase !== null ||
              !updateCheck.data?.available ||
              updateCheck.data.latestVersion !== availableVersion
            }
            onClick={() => {
              const version = availableVersion;
              if (
                !version ||
                updateInstallInFlight.current ||
                !updateCheck.data?.available ||
                updateCheck.data.latestVersion !== version
              )
                return;
              updateInstallInFlight.current = true;
              void act(
                () =>
                  installSoftwareUpdate(version, setUpdatePhase, api).then(
                    () => {
                      dismissUpdate();
                    },
                  ),
                "更新安装已交接",
                { refresh: false },
              ).finally(() => {
                updateInstallInFlight.current = false;
                setUpdatePhase(null);
              });
            }}
          >
            {updatePhase === "downloading" ? (
              <>
                <LoaderCircle size={14} className="spin" />
                正在下载并校验…
              </>
            ) : updatePhase === "installing" ? (
              <>
                <LoaderCircle size={14} className="spin" />
                正在准备安装…
              </>
            ) : (
              <>
                <Download size={14} />
                安装并重启
              </>
            )}
          </button>
          <button
            className="text-button"
            onClick={() => {
              navigate("settings", "updates");
              dismissUpdate();
            }}
          >
            版本说明
          </button>
          <button
            className="icon-button"
            aria-label="关闭更新提醒"
            onClick={dismissUpdate}
          >
            <X size={14} />
          </button>
        </div>
      )}
      {(notice || appearanceError) && (
        <button className="toast" onClick={() => setNotice("")}>
          {notice || appearanceError}
          <X size={14} />
        </button>
      )}
      <ChangelogDialog
        open={changelogOpen}
        onClose={() => setChangelogOpen(false)}
      />
      <CosmeticDragLayer drag={cosmeticDrag.drag} />
    </div>
  );
}
