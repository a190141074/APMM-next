// 装扮页只编排大类与真实资源页；应用、候选和分组仍走原来的资源管理流程。
import { useMemo, type PointerEvent } from "react";
import { ChevronLeft } from "lucide-react";
import {
  cosmeticBoards, resourcesForBoard, type CosmeticBoardKey,
} from "../../core/domain/cosmeticBoards";
import type { Route, SearchMode } from "../../core/domain/resources";
import type { ResourceRecord } from "../../core/ipc/generated/ResourceRecord";
import { ResourcePage } from "../ResourcePage";
import { CosmeticBoardGrid } from "./CosmeticBoardGrid";
import "./cosmetic-page-shell.css";

export function CosmeticsPage({
  board, onBoardChange, resources, search, searchMode,
  shortcuts, onPin, onDragStart, consumeClick,
  onSearchClear, focusKey, onFocusClear, resetToken,
}: {
  board?: CosmeticBoardKey;
  onBoardChange: (key?: CosmeticBoardKey) => void;
  resources: ResourceRecord[];
  search: string;
  searchMode: SearchMode;
  shortcuts: CosmeticBoardKey[];
  onPin: (key: CosmeticBoardKey) => void;
  onDragStart: (key: CosmeticBoardKey, event: PointerEvent<HTMLElement>) => void;
  consumeClick: () => boolean;
  onSearchClear: () => void;
  focusKey?: string;
  onFocusClear: () => void;
  resetToken: number;
}) {
  const current = cosmeticBoards.find((item) => item.key === board);
  const rows = useMemo(
    () => board ? resourcesForBoard(resources, board) : [],
    [resources, board],
  );
  return (
    <div className="cosmetics-page">
      {current ? (
        <>
          <div className="cosmetics-return">
            <button className="text-button" onClick={() => onBoardChange()}>
              <ChevronLeft size={16} />全部分类
            </button>
            <span>更多 / {current.label}</span>
          </div>
          <ResourcePage
            key={current.key}
            stateKey={`cosmetics:${current.key}`}
            title={current.label}
            route={current.category as Route}
            resources={rows}
            search={search}
            searchMode={searchMode}
            onSearchClear={onSearchClear}
            focusKey={focusKey}
            onFocusClear={onFocusClear}
            resetToken={resetToken}
          />
        </>
      ) : (
        <CosmeticBoardGrid
          resources={resources}
          search={search}
          searchMode={searchMode}
          shortcuts={shortcuts}
          onOpen={onBoardChange}
          onPin={onPin}
          onDragStart={onDragStart}
          consumeClick={consumeClick}
        />
      )}
    </div>
  );
}
