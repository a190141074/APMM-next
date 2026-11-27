// 紧凑列表按实体及其皮肤或部位展开；虚拟化仅裁剪界面，候选操作使用原始记录。
// 修改日期：2026-11-28。角色支持皮肤优先和部位优先，怪物保留实体、部位层级。
import { useMemo, useState, useLayoutEffect, type RefObject } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { ChevronDown, ChevronRight } from "lucide-react";
import type { ResourceRecord } from "../core/ipc/generated/ResourceRecord";
import {
  resourceGroupKey,
  resourceListEntries,
} from "../core/domain/resources";
import {
  resourceSizes,
  type ResourceSize,
  type ResourceListOrder,
} from "../core/domain/resourcePresentation";
import { useResourceActions } from "../hooks/useResourceActions";
import { ResourceCandidateRow } from "./ResourceCandidateRow";
export function ResourceList({
  rows,
  scrollRef,
  size,
  width,
  selected,
  onSelect,
  onMore,
  order = "skin",
}: {
  rows: ResourceRecord[];
  scrollRef: RefObject<HTMLDivElement>;
  size: ResourceSize;
  width: number;
  selected: Set<string>;
  onSelect: (key: string) => void;
  onMore: (key: string) => void;
  order?: ResourceListOrder;
}) {
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const actions = useResourceActions(rows);
  const entries = useMemo(
    () => resourceListEntries(rows, collapsed, order),
    [rows, collapsed, order],
  );
  const virtual = useVirtualizer({
    count: entries.length,
    getScrollElement: () => scrollRef.current,
    getItemKey: (index) => entries[index].key,
    estimateSize: (index) =>
      entries[index].kind === "heading" ? 46 : resourceSizes[size].thumb + 32,
    overscan: 3,
  });
  useLayoutEffect(() => {
    virtual.measure();
    // 等滚动容器挂载并完成换行后重测，避免旧估算高度遮住下一行按钮。
    const frame = requestAnimationFrame(() => {
      scrollRef.current
        ?.querySelectorAll<HTMLElement>(".resource-list-position")
        .forEach((element) => virtual.measureElement(element));
    });
    return () => cancelAnimationFrame(frame);
  }, [size, width, order, virtual, scrollRef]);
  return (
    <>
      <div
        className={`resource-list resource-list-${size}`}
        style={{ height: virtual.getTotalSize(), position: "relative" }}
      >
        {virtual.getVirtualItems().map((item) => {
          const entry = entries[item.index];
          return (
            <div
              key={item.key}
              data-index={item.index}
              ref={virtual.measureElement}
              className={`resource-list-position ${entry.depth ? "resource-list-child" : ""}`}
              style={{ transform: `translateY(${item.start}px)` }}
            >
              {entry.kind === "heading" ? (
                <button
                  className={`resource-list-heading ${entry.entity ? "resource-list-entity" : ""}`}
                  data-group-key={entry.key}
                  aria-expanded={!collapsed.has(entry.key)}
                  onClick={() =>
                    setCollapsed((current) => {
                      const next = new Set(current);
                      next.has(entry.key)
                        ? next.delete(entry.key)
                        : next.add(entry.key);
                      return next;
                    })
                  }
                >
                  {collapsed.has(entry.key) ? (
                    <ChevronRight size={15} />
                  ) : (
                    <ChevronDown size={15} />
                  )}
                  <strong>{entry.label}</strong>
                  <span>
                    {entry.count} {entry.entity ? "个部位" : "个资源"}
                  </span>
                </button>
              ) : (
                <ResourceCandidateRow
                  row={entry.row}
                  actions={actions}
                  compact
                  byPart={entry.depth === 1}
                  showVariant={
                    entry.depth === 1 &&
                    !(entry.row.category === "heroes" && order === "skin")
                  }
                  selected={selected.has(resourceGroupKey(entry.row))}
                  onSelect={() => onSelect(resourceGroupKey(entry.row))}
                  onMore={() => onMore(resourceGroupKey(entry.row))}
                />
              )}
            </div>
          );
        })}
      </div>
      {actions.notice && (
        <button
          className="toast"
          role="status"
          onClick={() => actions.setNotice("")}
        >
          {actions.notice}
        </button>
      )}
      {actions.dialogs}
    </>
  );
}
