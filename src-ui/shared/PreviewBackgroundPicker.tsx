// 大图预览共用背景偏好入口，切换只改变 CSS，不重新编码或复制原图。修改于 2026-11-29。
import "./preview-surface.css";

export type PreviewBackground = "glass" | "checker" | "light" | "dark";
const backgrounds: ReadonlyArray<readonly [PreviewBackground, string]> = [
  ["glass", "磨砂"],
  ["checker", "棋盘"],
  ["light", "浅色"],
  ["dark", "深色"],
];

export function PreviewBackgroundPicker({
  value,
  onChange,
}: {
  value: PreviewBackground;
  onChange: (background: PreviewBackground) => void;
}) {
  return (
    <div
      className="preview-background-picker"
      role="group"
      aria-label="透明图片预览背景"
      onPointerDown={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      {backgrounds.map(([key, label]) => (
        <button
          key={key}
          type="button"
          title={label + "背景"}
          aria-label={label + "背景"}
          aria-pressed={value === key}
          className={"background-" + key}
          onClick={() => onChange(key)}
        />
      ))}
    </div>
  );
}
