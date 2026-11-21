// 资源文件统一按资源库层级展示，分支勾选始终同步到叶项集合。
import { useState, type ReactNode } from "react";
import {
  buildSelectionTree,
  selectionTreeCounts,
  toggleSelectionBranch,
  type SelectionTreeItem,
  type SelectionTreeNode,
} from "../core/domain/selectionTree";

export function HierarchicalSelection<T>({
  items,
  selected,
  onSelect,
  label,
  renderPreview,
  renderAccessory,
  className = "",
}: {
  items: SelectionTreeItem<T>[];
  selected: ReadonlySet<string>;
  onSelect: (next: Set<string>) => void;
  label: string;
  renderPreview?: (item: SelectionTreeItem<T>) => ReactNode;
  renderAccessory?: (item: SelectionTreeItem<T>) => ReactNode;
  className?: string;
}) {
  const tree = buildSelectionTree(items);
  const [collapsed, setCollapsed] = useState(() => new Set<string>());

  const toggleExpanded = (key: string) =>
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const renderNode = (node: SelectionTreeNode<T>, depth: number): ReactNode => {
    const counts = selectionTreeCounts(node, selected);
    const open = !collapsed.has(node.key);
    const children = node.children.map((child) => renderNode(child, depth + 1));
    const files = node.items.map((item) => (
      <div className="selection-tree-file" key={item.id}>
        <input
          type="checkbox"
          aria-label={`选择 ${item.label || item.id}`}
          disabled={item.disabled}
          checked={!item.disabled && selected.has(item.id)}
          onChange={(event) => {
            const next = new Set(selected);
            if (event.target.checked) next.add(item.id);
            else next.delete(item.id);
            onSelect(next);
          }}
        />
        {renderPreview?.(item)}
        <div className="selection-tree-file-info">
          <strong>{item.label || item.id}</strong>
          {item.description && <small>{item.description}</small>}
        </div>
        {renderAccessory?.(item)}
      </div>
    ));
    return (
      <div className="selection-tree-node" key={node.key}>
        <div className="selection-tree-branch" style={{ paddingInlineStart: depth * 16 }}>
          <button
            type="button"
            className="selection-tree-expander"
            aria-label={`${open ? "折叠" : "展开"} ${node.label}`}
            aria-expanded={open}
            onClick={() => toggleExpanded(node.key)}
          >
            {open ? "▾" : "▸"}
          </button>
          <input
            type="checkbox"
            aria-label={`选择 ${node.label}`}
            disabled={!counts.total}
            checked={counts.total > 0 && counts.selected === counts.total}
            ref={(element) => {
              if (element)
                element.indeterminate =
                  counts.selected > 0 && counts.selected < counts.total;
            }}
            onChange={(event) =>
              onSelect(toggleSelectionBranch(node, selected, event.target.checked))
            }
          />
          <strong>{node.label}</strong>
          <small>{counts.selected}/{counts.total}</small>
        </div>
        {open && (files.length > 0 || children.length > 0) && (
          <div className="selection-tree-children">
            {children}
            {files}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className={`hierarchical-selection ${className}`} aria-label={label}>
      {tree.children.map((node) => renderNode(node, 0))}
    </div>
  );
}
