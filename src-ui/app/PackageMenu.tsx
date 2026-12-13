// 菜单收起时把键盘操作接回入口，随后打开的导入和导出向导也能回到这里。
import { useEffect, useRef, useState } from "react";
import { Download } from "lucide-react";
import { errorText } from "../core/domain/resources";
import { appService as api } from "../core/services/app";

const entries = [
  ["images", "导入 PNG", "添加图片到对应部位"],
  ["packages", "导入加密包", ".apmod · 支持历史包和分卷"],
  ["export", "导出加密包", "选择内容并设置包密码"],
] as const;
type Choice = (typeof entries)[number][0];

export function PackageMenu({
  disabled,
  onSelect,
  onError,
  onPickingChange,
}: {
  disabled: boolean;
  onSelect: (choice: Choice, paths: string[]) => void;
  onError: (message: string) => void;
  onPickingChange: (picking: boolean) => void;
}) {
  const menu = useRef<HTMLDetailsElement>(null);
  const trigger = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (menu.current && !menu.current.contains(event.target as Node))
        menu.current.open = false;
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  const close = () => {
    if (menu.current) menu.current.open = false;
    trigger.current?.focus({ preventScroll: true });
  };
  async function select(choice: Choice) {
    if (disabled || api.fileIntakeBusy) return;
    close();
    if (choice === "export") {
      onSelect(choice, []);
      return;
    }
    // 和部位添加、拖放共用同步锁，覆盖父组件禁用菜单前的重复点击。
    const release = api.beginFileIntake();
    if (!release) return;
    try {
      onPickingChange(true);
      const chosen = await api.chooseFiles(choice);
      const paths = Array.isArray(chosen) ? chosen : chosen ? [chosen] : [];
      if (menu.current && paths.length) onSelect(choice, [...new Set(paths)]);
    } catch (error) {
      if (menu.current) onError(errorText(error));
    } finally {
      release();
      onPickingChange(false);
      trigger.current?.focus({ preventScroll: true });
    }
  }
  return (
    <details
      ref={menu}
      className="package-menu"
      onToggle={(event) => setOpen(event.currentTarget.open)}
      onKeyDown={(event) => {
        if (event.key === "Escape" && event.currentTarget.open) {
          event.preventDefault();
          close();
        }
      }}
      onBlur={(event) => {
        if (
          event.relatedTarget &&
          !event.currentTarget.contains(event.relatedTarget)
        )
          event.currentTarget.open = false;
      }}
    >
      <summary ref={trigger} className="button primary">
        <Download size={16} />
        Mod 包 ▾
      </summary>
      <div>
        {entries.map(([key, label, detail]) => (
          <button
            key={key}
            disabled={disabled}
            onClick={() => void select(key)}
          >
            <strong>{label}</strong>
            <small>{detail}</small>
          </button>
        ))}
      </div>
    </details>
  );
}
