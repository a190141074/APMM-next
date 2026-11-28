// 固定导航与插件入口共用侧栏；装扮快捷项只是展示偏好，不建立第二份资源状态。
// 修改于 2026-11-28：完整任务进程使用正常应用导航入口。
import { Fragment, type PointerEvent } from "react";
import {
  LayoutDashboard,
  Users,
  CreditCard,
  Ghost,
  FolderClock,
  Grip,
  Blocks,
  Store,
  Puzzle,
  ListTodo,
  Settings,
  Upload,
} from "lucide-react";
import { labels, type Route } from "../core/domain/resources";
import type {
  ExtensionRoute,
  ExtensionSurface,
} from "../core/domain/extensionSurfaces";
import type { CosmeticBoardKey } from "../core/domain/cosmeticBoards";
import type { CosmeticDrag } from "../hooks/useCosmeticShortcutDrag";
import { CosmeticSidebar } from "../modules/cosmetics/CosmeticSidebar";
import { extensionIcon } from "../modules/extensions/ExtensionPageView";

export const navigationGroups = [
  {
    title: "工作区",
    items: [
      ["overview", LayoutDashboard],
      ["presets", ListTodo],
    ],
  },
  {
    title: "资源库",
    items: [
      ["heroes", Users],
      ["cards", CreditCard],
      ["monsters", Ghost],
      ["cosmetics", Grip],
      ["temporary", FolderClock],
    ],
  },
  {
    title: "插件库",
    items: [
      ["apx", Blocks],
      ["workshop", Store],
      ["author", Upload],
      ["auxiliary", Puzzle],
    ],
  },
  {
    title: "应用",
    items: [
      ["tasks", ListTodo],
      ["settings", Settings],
    ],
  },
] as const;

export function SidebarNavigation({
  target,
  collapsed,
  authorMode,
  extensions,
  onNavigate,
  shortcuts,
  selectedBoard,
  drag,
  onCosmeticSelect,
  onShortcutRemove,
  onDragStart,
  consumeClick,
}: {
  target: Route | ExtensionRoute;
  collapsed: boolean;
  authorMode: boolean;
  extensions: ExtensionSurface[];
  onNavigate: (route: Route | ExtensionRoute) => void;
  shortcuts: CosmeticBoardKey[];
  selectedBoard?: CosmeticBoardKey;
  drag: CosmeticDrag | null;
  onCosmeticSelect: (key: CosmeticBoardKey) => void;
  onShortcutRemove: (key: CosmeticBoardKey) => void;
  onDragStart: (
    key: CosmeticBoardKey,
    event: PointerEvent<HTMLElement>,
  ) => void;
  consumeClick: () => boolean;
}) {
  return (
    <nav>
      {navigationGroups.map((group) => (
        <section key={group.title}>
          <div className="nav-label">{collapsed ? "·" : group.title}</div>
          {group.items
            .filter(([key]) => key !== "author" || authorMode)
            .map(([key, Icon]) => (
              <Fragment key={key}>
                {key === "cosmetics" && (
                  <CosmeticSidebar
                    shortcuts={shortcuts}
                    selectedBoard={selectedBoard}
                    active={target === "cosmetics"}
                    collapsed={collapsed}
                    drag={drag}
                    onSelect={onCosmeticSelect}
                    onRemove={onShortcutRemove}
                    onDragStart={onDragStart}
                    consumeClick={consumeClick}
                  />
                )}
                <button
                  title={labels[key]}
                  className={`nav-item ${target === key ? "active" : ""}`}
                  aria-current={target === key ? "page" : undefined}
                  onClick={() => onNavigate(key)}
                >
                  <Icon size={18} />
                  {!collapsed && <span>{labels[key]}</span>}
                </button>
              </Fragment>
            ))}
        </section>
      ))}
      {extensions.length > 0 && (
        <section>
          <div className="nav-label">{collapsed ? "·" : "扩展插件"}</div>
          {extensions.map((page) => {
            const Icon = extensionIcon(page.icon);
            return (
              <button
                key={page.key}
                title={page.title}
                className={`nav-item ${target === page.key ? "active" : ""}`}
                aria-current={target === page.key ? "page" : undefined}
                onClick={() => onNavigate(page.key)}
              >
                <Icon size={18} />
                {!collapsed && <span>{page.title}</span>}
              </button>
            );
          })}
        </section>
      )}
    </nav>
  );
}
