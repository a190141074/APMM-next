import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SearchInput } from "../shared/SearchInput";

import { RefreshCw, Store } from "lucide-react";
import { appService } from "../core/services/app";
import { bytes } from "../core/domain/resources";
import {
  canOpenUiPreview,
  UI_PREVIEW_PAGES,
  uiPreviewInstallId,
  type UiPreviewFrameMessage,
  type UiPreviewStatus,
  type UiPreviewSource,
  type UiPreviewCandidate,
} from "../core/domain/uiPreview";
import { useBackend, useTasks } from "../hooks/useApp";
import { Badge } from "../shared/Ui";
import { ThemedSelect } from "../shared/ThemedSelect";
import { UiPreviewFrame, type UiPreviewFrameData } from "./UiPreviewFrame";
import { createUiPreviewHost } from "./uiPreviewHost";
import "./ui-preview.css";
type Catalog = {
  pages?: Array<{ page: string; label: string }>;
  candidates?: Array<{ id: string; page: string; supported?: boolean }>;
  directoryAvailable?: boolean;
  modCandidates?: UiPreviewCandidate[];
  targets?: Array<{
    page: string;
    viewState: Record<string, unknown>;
    slots: string[];
  }>;
};
const PREVIEW_IPC = {
  status: "ui_preview_status",
  catalog: "mod_preview_catalog",
} as const;
const labels: Record<string, string> = {
  Home: "主菜单",
  Hero: "角色",
  Fashion: "装扮",
  NewGameLibrary: "图鉴",
  AccountInfo: "名片",
};

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

/** 展示已安装插件的只读预览；离开此页面即卸载渲染 iframe。 */
export function UiPreviewPage({ onOpenMarket }: { onOpenMarket: () => void }) {
  const tasks = useTasks();
  const statusQuery = useBackend<UiPreviewStatus>(PREVIEW_IPC.status);
  const status = statusQuery.data;
  const usable = appService.native && canOpenUiPreview(status);
  const installId = uiPreviewInstallId(status);
  const [mode, setMode] = useState<"player" | "mod">("player");
  const [page, setPage] = useState<(typeof UI_PREVIEW_PAGES)[number]>("Home");
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [source, setSource] = useState<UiPreviewSource>({ kind: "original" });
  const sourceRef = useRef(source);
  const [frameData, setFrameData] = useState<UiPreviewFrameData>({
    mode: "player",
    page: "Home",
  });
  const [candidateFilter, setCandidateFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const [taskId, setTaskId] = useState<string | null>(null);
  const taskIdRef = useRef<string | null>(null);
  const [notice, setNotice] = useState("");
  const lifetime = useRef(new AbortController());
  const host = useMemo(() => createUiPreviewHost(), []);
  sourceRef.current = source;
  taskIdRef.current = taskId;

  useEffect(() => {
    lifetime.current = new AbortController();
    return () => {
      lifetime.current.abort();
      const running = taskIdRef.current;
      if (running) void appService.cancel(running).catch(() => undefined);
    };
  }, []);

  const refreshCatalog = useCallback(async () => {
    if (!usable) return null;
    const value = await appService.command<Catalog>(PREVIEW_IPC.catalog);
    setCatalog(value);
    return value;
  }, [usable]);

  useEffect(() => {
    if (!usable) {
      setCatalog(null);
      setFrameData({ mode: "player", page: "Home" });
      setMode("player");
      return;
    }
    void refreshCatalog().catch((error) => setNotice(errorMessage(error)));
  }, [usable, refreshCatalog]);

  const loadModPage = useCallback(
    async (
      requestedPage: string,
      viewState: Record<string, unknown> = {},
      requestedSource: UiPreviewSource = sourceRef.current,
    ) => {
      if (
        !usable ||
        !installId ||
        !UI_PREVIEW_PAGES.includes(
          requestedPage as (typeof UI_PREVIEW_PAGES)[number],
        )
      )
        throw Error("UI 预览插件尚未就绪。");
      setBusy(true);
      setNotice("");
      try {
        const payload = await host.loadSession(
          status!.entrypoint!,
          requestedPage,
          requestedSource,
          viewState,
          (id) => {
            taskIdRef.current = id;
            setTaskId(id);
          },
          lifetime.current.signal,
        );
        if (lifetime.current.signal.aborted) throw Error("预览已关闭");
        return payload;
      } finally {
        if (!lifetime.current.signal.aborted) setBusy(false);
      }
    },
    [host, installId, status?.entrypoint, usable],
  );

  const loadPageForFrame = useCallback(
    (requestedPage: string, viewState?: Record<string, unknown>) =>
      loadModPage(requestedPage, viewState, sourceRef.current),
    [loadModPage],
  );

  const changeMode = async (next: "player" | "mod") => {
    if (busy) return;
    if (next === "player") {
      setMode("player");
      setFrameData({ mode: "player", page });
      setNotice("");
      return;
    }
    try {
      const payload = await loadModPage(page, {}, sourceRef.current);
      setMode("mod");
      setFrameData({ mode: "mod", page, ...payload });
    } catch (error) {
      setNotice(errorMessage(error));
    }
  };

  const changePage = async (next: (typeof UI_PREVIEW_PAGES)[number]) => {
    if (busy || next === page) return;
    if (mode === "player") {
      setPage(next);
      setFrameData({ mode: "player", page: next });
      return;
    }
    try {
      const payload = await loadModPage(next, {}, sourceRef.current);
      setPage(next);
      setFrameData({ mode: "mod", page: next, ...payload });
    } catch (error) {
      setNotice(errorMessage(error));
    }
  };

  const changeSource = async (next: UiPreviewSource) => {
    if (busy || (next.kind === source.kind && next.kind !== "candidate"))
      return;
    if (
      next.kind === "candidate" &&
      source.kind === "candidate" &&
      next.hash === source.hash &&
      next.canonical === source.canonical
    )
      return;
    const previous = sourceRef.current;
    try {
      const target =
        next.kind === "candidate"
          ? catalog?.targets?.find((item) =>
              item.slots.includes(next.canonical),
            )
          : undefined;
      const nextPage =
        target &&
        UI_PREVIEW_PAGES.includes(
          target.page as (typeof UI_PREVIEW_PAGES)[number],
        )
          ? (target.page as (typeof UI_PREVIEW_PAGES)[number])
          : page;
      const viewState =
        target && next.kind === "candidate"
          ? { ...target.viewState, page: nextPage, canonical: next.canonical }
          : {};
      const payload = await loadModPage(nextPage, viewState, next);
      if (target) payload.session.scene.view_state = viewState;
      sourceRef.current = next;
      setSource(next);
      setPage(nextPage);
      setFrameData({
        mode: "mod",
        page: nextPage,
        ...payload,
        ...(target ? { viewState: { state: viewState } } : {}),
      });
      setNotice(
        next.kind === "candidate"
          ? "临时候选已载入；资源库与游戏文件未修改。"
          : next.kind === "original"
            ? "已切换到随包官方原版。"
            : "已读取实际应用目录快照。",
      );
    } catch (error) {
      sourceRef.current = previous;
      setNotice(errorMessage(error));
    }
  };

  const onFrameMessage = (message: UiPreviewFrameMessage) => {
    if (message.type === "navigate" || message.type === "state") {
      setPage(message.page);
      return;
    }
    if (message.type === "error") setNotice(message.message);
  };

  const candidates = catalog?.modCandidates ?? [];
  const visibleCandidates = candidates
    .filter((item) =>
      (item.name + " " + item.canonical)
        .toLocaleLowerCase()
        .includes(candidateFilter.trim().toLocaleLowerCase()),
    )
    .slice(0, 150);
  // 保留当前候选的选项，避免筛选或截断后选择器丢失已载入资源的名称。
  const selectedCandidate =
    source.kind === "candidate"
      ? candidates.find(
          (item) =>
            item.hash === source.hash && item.canonical === source.canonical,
        )
      : undefined;
  if (selectedCandidate && !visibleCandidates.includes(selectedCandidate))
    visibleCandidates.unshift(selectedCandidate);
  const currentCandidate =
    source.kind === "candidate"
      ? source.canonical + ":" + source.hash
      : source.kind;

  return (
    <div className="debug-page ui-preview-page">
      <div className="page-heading">
        <div>
          <div className="eyebrow">LOCAL UI PREVIEW</div>
          <h1>游戏界面预览</h1>
          <p>
            查看官方游戏 UI 布局，或把资源库候选临时叠加预览。不会应用 Mod
            到游戏目录。
          </p>
        </div>
        <button
          className="button subtle"
          disabled={busy || statusQuery.isFetching}
          onClick={() => void statusQuery.refetch()}
        >
          <RefreshCw size={16} /> 刷新状态
        </button>
      </div>

      <section className="ui-preview-status-row" aria-label="预览插件状态">
        <Badge tone={usable ? "success" : ""}>
          {statusQuery.isPending
            ? "检查中"
            : usable
              ? "UI 预览已就绪"
              : status?.installed
                ? "插件需要修复"
                : "UI 预览未安装"}
        </Badge>
        <small className="muted">
          {status?.version ? "v" + status.version : "可选插件"}
          {status?.bytes ? " · " + bytes(status.bytes) : ""}
          {typeof status?.pages === "number"
            ? " · " + status.pages + " 个页面"
            : ""}
        </small>
        <button className="button" onClick={onOpenMarket}>
          <Store size={15} />
          去插件市场
        </button>
      </section>

      {usable ? (
        <>
          <section className="settings-card ui-preview-controls">
            <div className="ui-preview-control-row">
              <label>
                预览内容
                <ThemedSelect
                  label="预览内容"
                  value={mode}
                  disabled={busy}
                  onValueChange={(value) =>
                    void changeMode(value as "player" | "mod")
                  }
                  options={[
                    { value: "player", label: "官方 UI 布局" },
                    { value: "mod", label: "Mod 效果" },
                  ]}
                />
              </label>
              <label>
                游戏页面
                <ThemedSelect
                  label="游戏页面"
                  value={page}
                  disabled={busy}
                  onValueChange={(value) =>
                    void changePage(value as (typeof UI_PREVIEW_PAGES)[number])
                  }
                  options={UI_PREVIEW_PAGES.map((value) => ({
                    value,
                    label: labels[value],
                  }))}
                />
              </label>
              {mode === "mod" && (
                <>
                  <label>
                    效果来源
                    <ThemedSelect
                      label="效果来源"
                      value={currentCandidate}
                      disabled={busy || !catalog}
                      onValueChange={(value) => {
                        if (value === "original" || value === "applied")
                          void changeSource({ kind: value });
                        else {
                          const selected = candidates.find(
                            (item) =>
                              item.canonical + ":" + item.hash === value,
                          );
                          if (selected)
                            void changeSource({
                              kind: "candidate",
                              canonical: selected.canonical,
                              hash: selected.hash,
                            });
                        }
                      }}
                      options={[
                        { value: "original", label: "随包官方原版" },
                        ...visibleCandidates.map((item) => ({
                          value: item.canonical + ":" + item.hash,
                          label:
                            "候选 · " +
                            (item.name || item.canonical) +
                            " · " +
                            item.hash.slice(0, 8),
                        })),
                        ...(catalog?.directoryAvailable
                          ? [{ value: "applied", label: "实际已应用目录" }]
                          : []),
                      ]}
                    />
                  </label>
                  <label>
                    筛选候选
                    <SearchInput
                      aria-label="筛选候选"
                      value={candidateFilter}
                      onChange={(event) =>
                        setCandidateFilter(event.target.value)
                      }
                      placeholder="名称或槽位"
                      disabled={busy}
                    />
                  </label>
                </>
              )}
            </div>
            {mode === "mod" && !candidates.length && (
              <p className="muted">
                资源库中没有可预览的临时候选；可查看官方原版，或连接游戏目录查看已应用内容。
              </p>
            )}
            {mode === "mod" && (
              <details>
                <summary>页面索引</summary>
                <button
                  className="button"
                  disabled={busy}
                  onClick={() =>
                    void refreshCatalog()
                      .then(() => setNotice("页面和候选索引已刷新。"))
                      .catch((error) => setNotice(errorMessage(error)))
                  }
                >
                  刷新页面索引
                </button>
              </details>
            )}
            {taskId && (
              <div className="action-row">
                <span>正在准备页面快照…</span>
                <button
                  className="button"
                  disabled={
                    !tasks.data?.find((task) => task.id === taskId)?.canCancel
                  }
                  onClick={() => void appService.cancel(taskId)}
                >
                  取消
                </button>
              </div>
            )}
          </section>
          <UiPreviewFrame
            key={status!.entrypoint!}
            entrypoint={status!.entrypoint!}
            data={frameData}
            onMessage={onFrameMessage}
            onLoadPage={mode === "mod" ? loadPageForFrame : undefined}
          />
        </>
      ) : status?.installed && !status.valid ? (
        <div className="empty">
          <h2>预览插件无法验证</h2>
          <p>{status.message || "请到插件市场重新选择受信 ZIP 安装。"}</p>
        </div>
      ) : !appService.native ? (
        <div className="empty">
          <h2>桌面版可用</h2>
          <p>请在 APMM Desktop 的插件市场安装 UI 预览插件后查看本地场景。</p>
        </div>
      ) : !status?.installed ? (
        <div className="empty">
          <h2>尚未安装预览插件</h2>
          <p>前往插件市场安装后即可查看游戏布局和 Mod 效果。</p>
        </div>
      ) : null}

      {(notice || statusQuery.error) && (
        <p className="ui-preview-notice" role="status">
          {notice || errorMessage(statusQuery.error)}
        </p>
      )}
    </div>
  );
}
