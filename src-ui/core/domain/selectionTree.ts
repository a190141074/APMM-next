// 多层文件选择共用的树模型，并集中计算分支勾选与可选项计数。
export type SelectionPathPart = { key: string; label: string };
export type SelectionTreeItem<T> = {
  id: string;
  path: SelectionPathPart[];
  value: T;
  disabled?: boolean;
  label?: string;
  description?: string;
};
export type SelectionTreeNode<T> = {
  key: string;
  label: string;
  children: SelectionTreeNode<T>[];
  items: SelectionTreeItem<T>[];
};

export function buildSelectionTree<T>(items: SelectionTreeItem<T>[]) {
  const root: SelectionTreeNode<T> = {
    key: "root",
    label: "",
    children: [],
    items: [],
  };
  for (const item of items) {
    let node = root;
    for (const part of item.path) {
      const key = `${node.key}/${encodeURIComponent(part.key)}`;
      let child = node.children.find((candidate) => candidate.key === key);
      if (!child) {
        child = { key, label: part.label, children: [], items: [] };
        node.children.push(child);
      }
      node = child;
    }
    node.items.push(item);
  }
  return root;
}

function descendants<T>(node: SelectionTreeNode<T>): SelectionTreeItem<T>[] {
  return [
    ...node.items,
    ...node.children.flatMap((child) => descendants(child)),
  ];
}

export function selectionTreeCounts<T>(
  node: SelectionTreeNode<T>,
  selected: ReadonlySet<string>,
) {
  const eligible = descendants(node).filter((item) => !item.disabled);
  return {
    selected: eligible.filter((item) => selected.has(item.id)).length,
    total: eligible.length,
  };
}

export function toggleSelectionBranch<T>(
  node: SelectionTreeNode<T>,
  selected: ReadonlySet<string>,
  checked: boolean,
) {
  const next = new Set(selected);
  for (const item of descendants(node)) {
    if (item.disabled) continue;
    if (checked) next.add(item.id);
    else next.delete(item.id);
  }
  return next;
}
