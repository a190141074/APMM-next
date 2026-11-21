// 大分类卡只提供浏览与快捷入口，资源应用继续由既有列表和详情负责。
import { useMemo, type PointerEvent } from "react";
import { ArrowRight, Link2, Pin } from "lucide-react";
import {
  cosmeticBoards,
  resourcesForBoard,
  type CosmeticBoardKey,
} from "../../core/domain/cosmeticBoards";
import {
  isResourceApplied,
  matchesSearch,
  type SearchMode,
} from "../../core/domain/resources";
import type { ResourceRecord } from "../../core/ipc/generated/ResourceRecord";
import { AssetImage, Badge, Empty } from "../../shared/Ui";
import { cosmeticIcons } from "./cosmeticIcons";
import "./cosmetics.css";

export function CosmeticBoardGrid({
  resources,
  search,
  searchMode,
  shortcuts,
  onOpen,
  onPin,
  onDragStart,
  consumeClick,
}: {
  resources: ResourceRecord[];
  search: string;
  searchMode: SearchMode;
  shortcuts: readonly CosmeticBoardKey[];
  onOpen: (key: CosmeticBoardKey) => void;
  onPin: (key: CosmeticBoardKey) => void;
  onDragStart: (
    key: CosmeticBoardKey,
    event: PointerEvent<HTMLElement>,
  ) => void;
  consumeClick: () => boolean;
}) {
  const boards = useMemo(() => {
    const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return cosmeticBoards
      .map((board) => {
        const rows = resourcesForBoard(resources, board.key);
        const mods = rows.reduce((total, row) => total + row.files.length, 0);
        return {
          ...board,
          rows,
          mods,
          applied: rows.filter(isResourceApplied).length,
          cover:
            rows.find((row) => row.originalUrl) ||
            rows.find((row) => row.files.length),
        };
      })
      .filter(
        (board) =>
          (board.key !== "other-cosmetics" || board.rows.length > 0) &&
          (!words.length ||
            words.every((word) => board.label.toLowerCase().includes(word)) ||
            board.rows.some((row) => matchesSearch(row, search, searchMode))),
      );
  }, [resources, search, searchMode]);

  return (
    <section className="cosmetic-overview" aria-label="装扮分类">
      <div className="resource-toolbar cosmetic-overview-heading">
        <div className="resource-heading">
          <h1>
            装扮 <span className="heading-count">{boards.length}</span>
          </h1>
          <p>按大类浏览，长按分类卡片可添加侧栏快捷方式。</p>
        </div>
      </div>
      {!boards.length ? (
        <Empty title="没有匹配的装扮分类" detail="尝试分类名称或资源名称。" />
      ) : (
        <div className="cosmetic-board-grid">
          {boards.map((board) => {
            const Icon = cosmeticIcons[board.key];
            const pinned = shortcuts.includes(board.key);
            const cover = board.cover;
            return (
              <article
                className="resource-card cosmetic-board-card"
                key={board.key}
                data-cosmetic-board={board.key}
              >
                <button
                  type="button"
                  className="cosmetic-board-open"
                  aria-label={`打开${board.label}`}
                  onPointerDown={(event) => onDragStart(board.key, event)}
                  onDragStart={(event) => event.preventDefault()}
                  onContextMenu={(event) => event.preventDefault()}
                  onClick={() => {
                    if (!consumeClick()) onOpen(board.key);
                  }}
                >
                  <div className="cosmetic-board-preview" aria-hidden="true">
                    {cover ? (
                      <AssetImage
                        thumbnail
                        path={cover.originalUrl || cover.files[0]?.path}
                        revision={
                          !cover.originalUrl ? cover.files[0]?.hash : undefined
                        }
                        status={cover.originalStatus}
                        label={board.label}
                      />
                    ) : (
                      <Icon
                        className="cosmetic-board-placeholder"
                        size={56}
                        strokeWidth={1.4}
                      />
                    )}
                    <span className="cosmetic-board-symbol">
                      <Icon size={20} />
                    </span>
                  </div>
                  <span className="cosmetic-board-name">
                    <strong>{board.label}</strong>
                    <ArrowRight size={16} aria-hidden="true" />
                  </span>
                  <span className="cosmetic-board-count">
                    {board.rows.length} 个资源 · {board.mods} 个 Mod
                  </span>
                </button>
                <div className="cosmetic-board-footer">
                  {board.applied ? (
                    <Badge tone="success">已应用 {board.applied}</Badge>
                  ) : (
                    <span className="muted">原版</span>
                  )}
                  <button
                    type="button"
                    className="icon-button cosmetic-pin-button"
                    disabled={pinned}
                    aria-label={
                      pinned
                        ? `${board.label}已添加快捷方式`
                        : `添加${board.label}快捷方式`
                    }
                    title={pinned ? "已添加快捷方式" : "添加快捷方式"}
                    onClick={() => onPin(board.key)}
                  >
                    {pinned ? <Link2 size={16} /> : <Pin size={16} />}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
