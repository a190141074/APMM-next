// 指针浮层不参与命中，长按进度属于功能反馈，不随减少动画设置跳过。
import { createPortal } from "react-dom";
import { Link2 } from "lucide-react";
import { cosmeticBoards } from "../../core/domain/cosmeticBoards";
import type { CosmeticDrag } from "../../hooks/useCosmeticShortcutDrag";
import { cosmeticIcons } from "./cosmeticIcons";
import "./cosmetics.css";

export function CosmeticDragLayer({ drag }: { drag: CosmeticDrag | null }) {
  if (!drag) return null;
  const board = cosmeticBoards.find((item) => item.key === drag.key)!;
  const Icon = cosmeticIcons[drag.key];
  return createPortal(
    <div className="cosmetic-drag-layer" aria-hidden="true">
      {drag.phase === "holding" ? (
        <svg
          className="cosmetic-hold-ring"
          data-cosmetic-hold-progress={drag.progress.toFixed(3)}
          viewBox="0 0 44 44"
          style={{ left: drag.x, top: drag.y }}
        >
          <circle className="cosmetic-ring-track" cx="22" cy="22" r="18" />
          <circle
            className="cosmetic-ring-progress"
            cx="22"
            cy="22"
            r="18"
            pathLength={1}
            strokeDasharray="1"
            strokeDashoffset={1 - drag.progress}
          />
        </svg>
      ) : (
        <div
          className={`cosmetic-drag-ghost ${drag.over ? "accepted" : ""}`}
          data-cosmetic-dragging={drag.key}
          style={{ left: drag.x, top: drag.y }}
        >
          <Icon size={22} />
          <strong>{board.label}</strong>
          <Link2 size={14} />
        </div>
      )}
    </div>,
    document.body,
  );
}
