// 装扮快捷项与固定入口共享导航；右键菜单仅删除本机快捷偏好。
import { useRef, useState, type PointerEvent } from "react";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Link2, Trash2 } from "lucide-react";
import {
  cosmeticBoards,
  type CosmeticBoardKey,
} from "../../core/domain/cosmeticBoards";
import type { CosmeticDrag } from "../../hooks/useCosmeticShortcutDrag";
import { cosmeticIcons } from "./cosmeticIcons";
import "./cosmetics.css";

function CosmeticShortcutItem({
  boardKey,
  selected,
  collapsed,
  inserting,
  onSelect,
  onRemove,
  onDragStart,
  consumeClick,
}: {
  boardKey: CosmeticBoardKey;
  selected: boolean;
  collapsed: boolean;
  inserting: boolean;
  onSelect: (key: CosmeticBoardKey) => void;
  onRemove: (key: CosmeticBoardKey) => void;
  onDragStart: (
    key: CosmeticBoardKey,
    event: PointerEvent<HTMLElement>,
  ) => void;
  consumeClick: () => boolean;
}) {
  const [open, setOpen] = useState(false);
  const pointerType = useRef("");
  const board = cosmeticBoards.find((item) => item.key === boardKey)!;
  const Icon = cosmeticIcons[boardKey];
  return (
    <DropdownMenu.Root open={open} onOpenChange={setOpen} modal={false}>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          className={`nav-item cosmetic-shortcut ${selected ? "active" : ""} ${inserting ? "cosmetic-insert-before" : ""}`}
          title={`${board.label} · 快捷方式`}
          aria-label={`${board.label}快捷方式`}
          aria-current={selected ? "page" : undefined}
          data-cosmetic-shortcut={boardKey}
          data-cosmetic-drop="shortcut"
          data-cosmetic-before={boardKey}
          onPointerDown={(event) => {
            pointerType.current = event.pointerType;
            // Radix 默认左键打开菜单；普通短按应导航，菜单仅由右键或键盘打开。
            if (event.button === 0) event.preventDefault();
            onDragStart(boardKey, event);
          }}
          onDragStart={(event) => event.preventDefault()}
          onClick={() => {
            if (!consumeClick()) onSelect(boardKey);
          }}
          onContextMenu={(event) => {
            event.preventDefault();
            // 触摸长按由拖动进度处理，不让浏览器生成的菜单打断重排。
            if (pointerType.current !== "touch") setOpen(true);
          }}
          onKeyDown={(event) => {
            if (
              event.key === "ContextMenu" ||
              (event.shiftKey && event.key === "F10")
            ) {
              event.preventDefault();
              setOpen(true);
            } else if (event.key === "Enter" || event.key === " ") {
              event.preventDefault();
              onSelect(boardKey);
            }
          }}
        >
          <span className="cosmetic-shortcut-icon">
            <Icon size={18} />
            <Link2
              className="cosmetic-shortcut-badge"
              size={10}
              aria-hidden="true"
            />
          </span>
          {!collapsed && <span>{board.label}</span>}
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content
          className="cosmetic-shortcut-menu"
          side="right"
          align="start"
          sideOffset={6}
          onCloseAutoFocus={(event) => event.preventDefault()}
        >
          <DropdownMenu.Item
            className="cosmetic-shortcut-menu-item"
            onSelect={() => onRemove(boardKey)}
          >
            <Trash2 size={15} />
            移除快捷方式
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

export function CosmeticSidebar({
  shortcuts,
  selectedBoard,
  active,
  collapsed,
  drag,
  onSelect,
  onRemove,
  onDragStart,
  consumeClick,
}: {
  shortcuts: readonly CosmeticBoardKey[];
  selectedBoard?: CosmeticBoardKey;
  active: boolean;
  collapsed: boolean;
  drag: CosmeticDrag | null;
  onSelect: (key: CosmeticBoardKey) => void;
  onRemove: (key: CosmeticBoardKey) => void;
  onDragStart: (
    key: CosmeticBoardKey,
    event: PointerEvent<HTMLElement>,
  ) => void;
  consumeClick: () => boolean;
}) {
  const dragging = drag?.phase === "dragging";
  return (
    <div className="cosmetic-sidebar">
      {shortcuts.map((key) => (
        <CosmeticShortcutItem
          key={key}
          boardKey={key}
          selected={active && selectedBoard === key}
          collapsed={collapsed}
          inserting={
            !!dragging && drag.over && drag.before === key && drag.key !== key
          }
          onSelect={onSelect}
          onRemove={onRemove}
          onDragStart={onDragStart}
          consumeClick={consumeClick}
        />
      ))}
      {dragging && (
        <div
          className={`cosmetic-drop-zone ${drag.over && !drag.before ? "over" : ""}`}
          data-cosmetic-drop="append"
          role="status"
          aria-live="polite"
          title="拖拽到此"
        >
          拖拽到此
        </div>
      )}
    </div>
  );
}
