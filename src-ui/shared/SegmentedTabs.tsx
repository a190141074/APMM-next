// 共享横向标签使用手动激活：方向键只移动焦点，Enter 或空格才切换内容。
// Modified by OpenAI - 2026-12-15。支持标签内的短徽标。
import { useId, useRef } from "react";

export function SegmentedTabs({
  label,
  value,
  options,
  disabled = false,
  variant = "segmented",
  idPrefix,
  controls,
  className = "",
  onChange,
}: {
  label: string;
  value: string;
  options: { value: string; label: string; detail?: string; badge?: string }[];
  disabled?: boolean;
  variant?: "underline" | "segmented";
  idPrefix?: string;
  controls?: string;
  className?: string;
  onChange: (value: string) => void;
}) {
  const generatedId = useId();
  const id = idPrefix ?? generatedId;
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  return (
    <div className={`segmented-scroll tabs-${variant} ${className}`.trim()}>
      <div
        className="segmented-tabs"
        role="tablist"
        aria-label={label}
        aria-orientation="horizontal"
      >
        {options.map((option, index) => (
          <button
            key={option.value}
            ref={(el) => {
              refs.current[index] = el;
            }}
            id={`${id}-${option.value}`}
            type="button"
            role="tab"
            aria-controls={controls}
            aria-selected={value === option.value}
            tabIndex={value === option.value ? 0 : -1}
            disabled={disabled}
            onClick={() => onChange(option.value)}
            onKeyDown={(event) => {
              const next =
                event.key === "ArrowRight"
                  ? (index + 1) % options.length
                  : event.key === "ArrowLeft"
                    ? (index + options.length - 1) % options.length
                    : event.key === "Home"
                      ? 0
                      : event.key === "End"
                        ? options.length - 1
                        : -1;
              if (next >= 0) {
                event.preventDefault();
                refs.current[next]?.focus();
              }
            }}
          >
            <span className="segmented-tab-label">
              {option.label}
              {option.badge && (
                <span className="segmented-tab-badge">{option.badge}</span>
              )}
            </span>
            {option.detail && <small>{option.detail}</small>}
          </button>
        ))}
      </div>
    </div>
  );
}
