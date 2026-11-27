// 修改日期：2026-11-28。重复点击紧凑按钮切换角色排列，分组和候选操作保留原资源身份。
import { ResourceDetail } from "./ResourceDetail";
import { ResourceList } from "./ResourceList";
import { ResourceGroupCard } from "./ResourceGroupCard";
import {
  resourceSizes,
  resourceSizeStyle,
  readResourceSize,
  readResourceListOrder,
  type ResourceSize,
} from "../core/domain/resourcePresentation";
import { useResourceLayout } from "../hooks/useResourceLayout";
import { useResourceDetailMotion } from "../hooks/useResourceDetailMotion";
import "../resource-feedback.css";
import { useState, useMemo, useRef, useEffect, useLayoutEffect } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  LayoutGrid,
  List,
  ListTree,
  FolderOpen,
  CheckSquare,
} from "lucide-react";
import type { ResourceRecord } from "../core/ipc/generated/ResourceRecord";
import {
  filterResources,
  filterResourceGroups,
  groupResources,
  labels,
  type Route,
  type Filter,
  type SearchMode,
  resourceGroupKey,
} from "../core/domain/resources";
import { useActions } from "../hooks/useApp";
import { Empty } from "../shared/Ui";
import { ResourceSizeControls } from "./ResourceSizeControls";
import { ResourceSelectionBar } from "./ResourceSelectionBar";
import {
  resourceSelection,
  toggleCurrentResults,
} from "../core/domain/resourceSelection";
import { ThemedSelect } from "../shared/ThemedSelect";
const memory = new Map<
  string,
  {
    filter: Filter;
    section: string;
    size: ResourceSize;
    scroll: number;
    selected: string[];
  }
>();
export function ResourcePage({
  route,
  search,
  resources,
  searchMode = "smart",
  onSearchClear,
  focusKey,
  onFocusClear,
  resetToken,
  stateKey = route,
  title,
}: {
  route: Route;
  search: string;
  resources: ResourceRecord[];
  searchMode?: SearchMode;
  onSearchClear?: () => void;
  focusKey?: string;
  onFocusClear?: () => void;
  resetToken?: number;
  stateKey?: string;
  title?: string;
}) {
  const initial = memory.get(stateKey);
  const [filter, setFilter] = useState<Filter>(initial?.filter || "all");
  const [section, setSection] = useState(initial?.section || "");
  const [unified, setUnified] = useState(
    () => localStorage.getItem("apmm.resource-size-unified") !== "false",
  );
  const [size, setSize] = useState<ResourceSize>(() =>
    readResourceSize(localStorage, stateKey),
  );
  const [listOrder, setListOrder] = useState(() =>
    readResourceListOrder(localStorage, stateKey),
  );
  const [selected, setSelected] = useState<Set<string>>(
    new Set(initial?.selected),
  );
  const [detail, setDetail] = useState<string | null>(null);
  const { api, act, applyResources, pendingTargets, notice, setNotice } =
    useActions();
  const page = useRef<HTMLDivElement>(null);
  const detailOpener = useRef<HTMLElement | null>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const {
    layout,
    change: changeLayout,
    rememberScroll,
  } = useResourceLayout(scroll, stateKey, initial?.scroll || 0, route);
  const scrollPosition = useRef(initial?.scroll || 0);
  const compact = () => {
    if (layout !== "list") {
      changeLayout("list");
    } else if (route === "heroes") {
      const next = listOrder === "skin" ? "part" : "skin";
      localStorage.setItem(`apmm.resource-list-order.${stateKey}`, next);
      setListOrder(next);
      scroll.current?.scrollTo({ top: 0 });
    }
  };
  const [width, setWidth] = useState(900);
  const filtered = useMemo(
    () =>
      filterResources(resources, route, search, filter, section, searchMode),
    [resources, route, search, filter, section, searchMode],
  );
  const groups = useMemo(
    () =>
      filterResourceGroups(
        resources,
        route,
        search,
        filter,
        section,
        searchMode,
      ),
    [resources, route, search, filter, section, searchMode],
  );
  const columns = Math.max(
    1,
    Math.floor(width / resourceSizes[size].cardWidth),
  );
  const height = resourceSizes[size].cardHeight;
  const virtual = useVirtualizer({
    enabled: layout === "grid",
    count: layout !== "list" ? Math.ceil(groups.length / columns) : 0,
    getScrollElement: () => scroll.current,
    estimateSize: () => height,
    overscan: 2,
  });
  useEffect(() => {
    // 切换预览尺寸时清除旧行高，避免相邻卡片重叠或留下多余空隙。
    virtual.measure();
  }, [height, virtual]);
  useEffect(() => {
    const el = scroll.current;
    if (!el) return;
    const observer = new ResizeObserver(() => setWidth(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  useEffect(
    () => () => {
      memory.set(stateKey, {
        filter,
        section,
        size,
        scroll: scrollPosition.current,
        selected: [...selected],
      });
    },
    [stateKey, filter, section, size, selected],
  );
  const sections = [
    ...new Map(
      resources
        .filter((r) => r.category === route)
        .map((r) => [r.section, r.sectionLabel]),
    ).entries(),
  ];
  const fullGroups = useMemo(
    () =>
      groupResources(
        resources.filter((r) => r.category === route),
        route,
      ),
    [resources, route],
  );
  const detailGroup = fullGroups.find((g) => g.key === detail);
  useResourceDetailMotion(page, detailGroup?.key ?? null);
  const openDetail = (key: string) => {
    const active = document.activeElement;
    detailOpener.current =
      active instanceof HTMLElement && page.current?.contains(active)
        ? active
        : null;
    setDetail(key);
  };
  useLayoutEffect(() => {
    if (detailGroup) {
      page.current
        ?.querySelector<HTMLButtonElement>(".detail-back")
        ?.focus({ preventScroll: true });
    } else {
      // 返回时恢复触发按钮的焦点，不抢走侧栏或搜索框的后续焦点。
      const active = document.activeElement;
      if (
        detailOpener.current?.isConnected &&
        (active === document.body || (active && page.current?.contains(active)))
      )
        detailOpener.current.focus({ preventScroll: true });
      detailOpener.current = null;
    }
  }, [detailGroup?.key]);
  useEffect(() => {
    const row = resources.find((r) => r.key === focusKey);
    if (row) {
      // 搜索建议的明确定位优先于这个板块上一次保存的状态和部位筛选。
      setFilter("all");
      setSection("");
      setDetail(resourceGroupKey(row));
    }
  }, [focusKey]);
  // 侧栏重复点击当前资源分类时，仅刷新列表层，不保留上一次打开的详情。
  const previousReset = useRef(resetToken);
  useEffect(() => {
    if (resetToken === previousReset.current) return;
    previousReset.current = resetToken;
    setDetail(null);
    scroll.current?.scrollTo({ top: 0 });
    onFocusClear?.();
  }, [resetToken]);
  const toggle = (key: string) =>
    setSelected((s) => {
      const next = new Set(s);
      next.has(key) ? next.delete(key) : next.add(key);
      return next;
    });
  const changeSize = (next: ResourceSize) => {
    setSize(next);
    localStorage.setItem(
      unified ? "apmm.resource-size-global" : "apmm.resource-size." + stateKey,
      next,
    );
  };
  const changeUnified = (next: boolean) => {
    setUnified(next);
    localStorage.setItem("apmm.resource-size-unified", String(next));
    if (next) localStorage.setItem("apmm.resource-size-global", size);
    else setSize(readResourceSize(localStorage, stateKey));
  };
  const selectionGroups = useMemo(
    () => (layout === "list" ? groupResources(filtered, route) : groups),
    [layout, filtered, route, groups],
  );
  const selection = useMemo(
    () => resourceSelection(selectionGroups, selected, pendingTargets),
    [selectionGroups, selected, pendingTargets],
  );
  return (
    <div
      ref={page}
      className={`resource-page ${detailGroup ? "showing-detail" : ""}`}
    >
      <div className="resource-toolbar">
        <div className="resource-heading">
          <h1>
            {title || labels[route]}
            <span className="heading-count">
              {layout === "list"
                ? `${filtered.length} 个资源`
                : `${groups.length} 个资源组`}
            </span>
          </h1>
        </div>
        <div className="filterbar">
          <div className="segments">
            {[
              ["all", "全部"],
              ["applied", "已应用"],
              ["has-mod", "有 Mod"],
              ["no-mod", "无 Mod"],
            ].map(([value, label]) => (
              <button
                key={value}
                className={filter === value ? "active" : ""}
                onClick={() => setFilter(value as Filter)}
              >
                {label}
              </button>
            ))}
          </div>
          <ThemedSelect
            value={section}
            onValueChange={setSection}
            label="资源部位"
            options={[
              { value: "", label: "全部部位" },
              ...sections.map(([value, label]) => ({ value, label })),
            ]}
          />
          <div className="spacer" />
          <div
            className="resource-view-mode"
            role="group"
            aria-label="资源布局"
          >
            <button
              title={
                route === "heroes"
                  ? `紧凑 · ${listOrder === "skin" ? "皮肤优先" : "部位优先"}（再次点击切换）`
                  : "紧凑"
              }
              aria-label="紧凑"
              aria-pressed={layout === "list"}
              data-order={route === "heroes" ? listOrder : "part"}
              onClick={compact}
            >
              {route === "heroes" && listOrder === "skin" ? (
                <ListTree size={16} />
              ) : (
                <List size={16} />
              )}
            </button>
            <button
              title="分组浏览"
              aria-label="分组浏览"
              aria-pressed={layout === "grid"}
              onClick={() => changeLayout("grid")}
            >
              <LayoutGrid size={16} />
            </button>
          </div>
          <ResourceSizeControls
            size={size}
            unified={unified}
            onSizeChange={changeSize}
            onUnifiedChange={changeUnified}
          />
          <button
            className="icon-button"
            title={
              selection.allVisibleSelected ? "取消选择当前结果" : "全选当前结果"
            }
            aria-label={
              selection.allVisibleSelected ? "取消选择当前结果" : "全选当前结果"
            }
            aria-pressed={selection.allVisibleSelected}
            disabled={!selectionGroups.length}
            onClick={() =>
              setSelected((current) =>
                toggleCurrentResults(selectionGroups, current),
              )
            }
          >
            <CheckSquare size={18} />
          </button>
          <button
            className="button subtle"
            onClick={() => void act(() => api.task("scan", "扫描游戏 Mod"))}
          >
            <FolderOpen size={16} />
            扫描本地
          </button>
        </div>
      </div>
      <ResourceSelectionBar
        selection={selection}
        wholeGroups={layout !== "list"}
        onRestore={(items) => void applyResources(items, "所选资源已还原")}
        onExport={(items) =>
          void act(async () => {
            const destination = await api.saveFile("APMM-selected.zip");
            if (destination)
              return api.task("quick-export", "批量导出", {
                destination,
                mode: "zip",
                items,
              });
          })
        }
        onClear={() => setSelected(new Set())}
      />
      <div
        className="resource-scroll"
        data-layout={layout}
        style={resourceSizeStyle(size)}
        ref={scroll}
        onScroll={(e) => {
          scrollPosition.current = e.currentTarget.scrollTop;
          rememberScroll(e.currentTarget.scrollTop);
        }}
      >
        {!(layout === "list" ? filtered.length : groups.length) ? (
          <Empty
            title="还没有找到资源"
            detail="调整筛选条件，导入 Mod，或安装辅助插件提取游戏原图。"
          />
        ) : layout === "list" ? (
          <ResourceList
            rows={filtered}
            scrollRef={scroll}
            size={size}
            width={width}
            selected={selected}
            onSelect={toggle}
            onMore={openDetail}
            order={listOrder}
          />
        ) : (
          <div style={{ height: virtual.getTotalSize(), position: "relative" }}>
            {virtual.getVirtualItems().map((v) => (
              <div
                key={v.key}
                className="resource-row"
                style={{
                  height,
                  transform: `translateY(${v.start}px)`,
                  gridTemplateColumns: `repeat(${columns},minmax(0,1fr))`,
                }}
              >
                {groups
                  .slice(v.index * columns, (v.index + 1) * columns)
                  .map((g) => (
                    <ResourceGroupCard
                      key={g.key}
                      group={g}
                      route={route}
                      selected={selected.has(g.key)}
                      onSelect={() => toggle(g.key)}
                      onOpen={() => openDetail(g.key)}
                    />
                  ))}
              </div>
            ))}
          </div>
        )}
      </div>
      {detailGroup && (
        <ResourceDetail
          resources={detailGroup.resources}
          filter={filter}
          section={section}
          search={search}
          searchMode={searchMode}
          size={size}
          unified={unified}
          onSizeChange={changeSize}
          onUnifiedChange={changeUnified}
          onClearFilters={() => {
            setFilter("all");
            setSection("");
            onSearchClear?.();
          }}
          focusKey={focusKey}
          onClose={() => {
            setDetail(null);
            onFocusClear?.();
          }}
        />
      )}
      {notice && (
        <button className="toast" onClick={() => setNotice("")}>
          {notice}
        </button>
      )}
    </div>
  );
}
