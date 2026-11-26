// 沿用 NapCat 的 WAAPI opacity/transform 与当前帧接续；导航本身立即提交。
import { useLayoutEffect, useRef, type RefObject } from "react";
import { useAppearance } from "./useAppearance";

export function useResourceDetailMotion(
  ref: RefObject<HTMLElement>,
  detailKey: string | null,
) {
  const { appearance } = useAppearance();
  const previous = useRef(detailKey);
  const animation = useRef<Animation | null>(null);
  const cancel = () => {
    const current = animation.current;
    animation.current = null;
    if (current) {
      current.onfinish = null;
      current.cancel();
    }
  };

  useLayoutEffect(() => {
    const changed = previous.current !== detailKey;
    previous.current = detailKey;
    const el = ref.current;
    // 相同容器接续当前帧，快速返回再打开时不跳回动画起点。
    const current =
      el && animation.current?.playState === "running"
        ? getComputedStyle(el)
        : null;
    const from = current
      ? { opacity: current.opacity, transform: current.transform }
      : {
          opacity: 0.78,
          transform: detailKey ? "translateX(7px)" : "translateX(-5px)",
        };
    cancel();
    if (
      !changed ||
      !el ||
      !el.animate ||
      document.hidden ||
      appearance.reduceMotion ||
      matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    const next = el.animate(
      [from, { opacity: 1, transform: "none" }],
      { duration: 155, easing: "cubic-bezier(.16,1,.3,1)" },
    );
    animation.current = next;
    next.onfinish = () => {
      if (animation.current === next) animation.current = null;
    };
  }, [ref, detailKey, appearance.reduceMotion]);

  useLayoutEffect(() => {
    const media = matchMedia("(prefers-reduced-motion: reduce)");
    const changed = () => {
      if (media.matches || document.hidden) cancel();
    };
    media.addEventListener("change", changed);
    document.addEventListener("visibilitychange", changed);
    return () => {
      media.removeEventListener("change", changed);
      document.removeEventListener("visibilitychange", changed);
      cancel();
    };
  }, []);
}
