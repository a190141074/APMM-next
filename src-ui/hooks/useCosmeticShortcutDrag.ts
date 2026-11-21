// 内部快捷拖动独立于 PNG/APMod 文件导入；取消和卸载均释放指针捕获及计时资源。
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent,
} from "react";
import {
  isCosmeticBoardKey,
  type CosmeticBoardKey,
} from "../core/domain/cosmeticBoards";

export type CosmeticDrag = {
  key: CosmeticBoardKey;
  phase: "holding" | "dragging";
  progress: number;
  x: number;
  y: number;
  over: boolean;
  before?: CosmeticBoardKey;
};

type DragSession = {
  id: number;
  source: HTMLElement;
  startX: number;
  startY: number;
  started: number;
  state: CosmeticDrag;
};

function landing(x: number, y: number) {
  const target = document
    .elementFromPoint(x, y)
    ?.closest<HTMLElement>("[data-cosmetic-drop]");
  const before = target?.dataset.cosmeticBefore;
  return {
    over: !!target,
    before: isCosmeticBoardKey(before) ? before : undefined,
  };
}

/** 按住 650ms 才拖动；满环前超过 8px 的移动取消本次手势，避免误开分类。 */
export function useCosmeticShortcutDrag({
  onDrop,
  blocked,
  resetKey,
}: {
  onDrop: (key: CosmeticBoardKey, before?: CosmeticBoardKey) => void;
  blocked: boolean;
  resetKey: string;
}) {
  const [drag, setDrag] = useState<CosmeticDrag | null>(null);
  const session = useRef<DragSession | null>(null);
  const frame = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const sourceObserver = useRef<MutationObserver | null>(null);
  const skippedClick = useRef(false);
  const options = useRef({ onDrop, blocked });
  options.current = { onDrop, blocked };

  const clearSession = useCallback((suppressClick: boolean) => {
    const current = session.current;
    if (current && suppressClick) skippedClick.current = true;
    session.current = null;
    clearTimeout(timer.current);
    cancelAnimationFrame(frame.current);
    sourceObserver.current?.disconnect();
    sourceObserver.current = null;
    timer.current = undefined;
    frame.current = 0;
    if (current) {
      current.source.removeAttribute("data-cosmetic-drag-source");
      if (current.source.hasPointerCapture(current.id))
        current.source.releasePointerCapture(current.id);
    }
    setDrag(null);
  }, []);

  // 外部取消抑制本次松手产生的点击；零参入口不把 blur 的事件实参当作选项。
  const cancel = useCallback(() => clearSession(true), [clearSession]);

  const start = useCallback(
    (key: CosmeticBoardKey, event: PointerEvent<HTMLElement>) => {
      if (
        event.button !== 0 ||
        event.isPrimary === false ||
        options.current.blocked
      )
        return;
      clearSession(false);
      skippedClick.current = false;
      const source = event.currentTarget;
      const state: CosmeticDrag = {
        key,
        phase: "holding",
        progress: 0,
        x: event.clientX,
        y: event.clientY,
        over: false,
      };
      const current: DragSession = {
        id: event.pointerId,
        source,
        startX: event.clientX,
        startY: event.clientY,
        started: performance.now(),
        state,
      };
      session.current = current;
      source.setPointerCapture(event.pointerId);
      // 页面内容异步刷新移除源卡片时立即取消，不等下一次指针移动。
      sourceObserver.current = new MutationObserver(() => {
        if (session.current === current && !source.isConnected) cancel();
      });
      sourceObserver.current.observe(document.body, {
        childList: true,
        subtree: true,
      });
      setDrag(state);
      const progress = () => {
        if (session.current !== current || current.state.phase !== "holding")
          return;
        current.state = {
          ...current.state,
          progress: Math.min((performance.now() - current.started) / 650, 1),
        };
        setDrag(current.state);
        frame.current = requestAnimationFrame(progress);
      };
      frame.current = requestAnimationFrame(progress);
      timer.current = setTimeout(() => {
        if (session.current !== current) return;
        if (options.current.blocked || !source.isConnected) {
          cancel();
          return;
        }
        cancelAnimationFrame(frame.current);
        frame.current = 0;
        skippedClick.current = true;
        source.dataset.cosmeticDragSource = "true";
        current.state = {
          ...current.state,
          phase: "dragging",
          progress: 1,
          ...landing(current.state.x, current.state.y),
        };
        setDrag(current.state);
      }, 650);
    },
    [cancel, clearSession],
  );

  const consumeClick = useCallback(() => {
    const skipped = skippedClick.current;
    skippedClick.current = false;
    return skipped;
  }, []);

  useEffect(() => {
    const move = (event: globalThis.PointerEvent) => {
      const current = session.current;
      if (!current || event.pointerId !== current.id) return;
      if (!current.source.isConnected || options.current.blocked) {
        cancel();
        return;
      }
      if (current.state.phase === "holding") {
        if (
          Math.hypot(
            event.clientX - current.startX,
            event.clientY - current.startY,
          ) > 8
        ) {
          cancel();
        }
        return;
      }
      event.preventDefault();
      current.state = {
        ...current.state,
        x: event.clientX,
        y: event.clientY,
        ...landing(event.clientX, event.clientY),
      };
      setDrag(current.state);
    };
    const finish = (event: globalThis.PointerEvent) => {
      const current = session.current;
      if (!current || event.pointerId !== current.id) return;
      const target = landing(event.clientX, event.clientY);
      const accepted =
        current.state.phase === "dragging" &&
        target.over &&
        !options.current.blocked;
      // 正常短按只释放会话；拖动结束继续抑制随后的 click，避免同时打开分类。
      clearSession(current.state.phase === "dragging");
      if (accepted) options.current.onDrop(current.state.key, target.before);
    };
    const pointerCancelled = (event: globalThis.PointerEvent) => {
      if (session.current?.id === event.pointerId) cancel();
    };
    const captureLost = (event: globalThis.PointerEvent) => {
      const current = session.current;
      if (!current || current.id !== event.pointerId) return;
      // 旧源的迟到通知，或同一指针已在新会话重新捕获时，不能取消新按住。
      if (
        event.target !== current.source ||
        current.source.hasPointerCapture(current.id)
      )
        return;
      cancel();
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape" && session.current) {
        event.preventDefault();
        cancel();
      }
    };
    const hidden = () => {
      if (document.hidden) cancel();
    };
    window.addEventListener("pointermove", move, { passive: false });
    window.addEventListener("pointerup", finish);
    window.addEventListener("pointercancel", pointerCancelled);
    window.addEventListener("lostpointercapture", captureLost);
    window.addEventListener("keydown", key);
    window.addEventListener("blur", cancel);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", finish);
      window.removeEventListener("pointercancel", pointerCancelled);
      window.removeEventListener("lostpointercapture", captureLost);
      window.removeEventListener("keydown", key);
      window.removeEventListener("blur", cancel);
      document.removeEventListener("visibilitychange", hidden);
      cancel();
    };
  }, [cancel, clearSession]);

  useEffect(() => {
    cancel();
  }, [blocked, resetKey, cancel]);
  return { drag, start, consumeClick, cancel };
}
