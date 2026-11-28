// 搜索与筛选输入统一使用现有放大镜图标，保留原生输入属性和键盘行为。修改于 2026-11-29。
import type { ComponentProps } from "react";
import { Search } from "lucide-react";
import "./search-input.css";

export function SearchInput(props: ComponentProps<"input">) {
  return (
    <span className="search-input">
      <Search size={16} aria-hidden="true" />
      <input {...props} />
    </span>
  );
}
