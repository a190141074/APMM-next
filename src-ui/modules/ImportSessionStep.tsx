// Modified by OpenAI - 2026-12-01
// 各审查阶段独立滚动正文，操作区在文件清单或结果较长时仍可直接使用。
import type { ReactNode } from "react";

export function ImportSessionStep({
  children,
  actions,
  notice,
  note,
}: {
  children: ReactNode;
  actions: ReactNode;
  notice?: string;
  note?: ReactNode;
}) {
  return (
    <>
      <div className="wizard-body">
        {note}
        {children}
        {notice && <p role="status">{notice}</p>}
      </div>
      <footer className="wizard-footer">{actions}</footer>
    </>
  );
}
