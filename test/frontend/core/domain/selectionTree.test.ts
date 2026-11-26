import { describe, expect, it } from "vitest";
import {
  buildSelectionTree,
  selectionTreeCounts,
  toggleSelectionBranch,
} from "../../../../src-ui/core/domain/selectionTree";

describe("hierarchical selection tree", () => {
  it("groups files by category, entity, section, and resource while preserving eligible selections", () => {
    const path = (category: string, entity: string, section: string, resource: string) => [
      { key: category, label: category },
      { key: entity, label: entity },
      { key: section, label: section },
      { key: resource, label: resource },
    ];
    const tree = buildSelectionTree([
      { id: "a", path: path("heroes", "hero-1", "idle", "card"), value: "a" },
      { id: "b", path: path("heroes", "hero-1", "idle", "card"), value: "b" },
      { id: "c", path: path("heroes", "hero-2", "idle", "card"), value: "c" },
      {
        id: "duplicate",
        path: path("heroes", "hero-1", "idle", "card"),
        value: "duplicate",
        disabled: true,
      },
      {
        id: "outside",
        path: path("monsters", "monster-1", "card", "portrait"),
        value: "outside",
      },
    ]);

    const hero = tree.children[0];
    const resource = hero.children[0].children[0].children[0];
    expect(tree.children.map((node) => node.label)).toEqual(["heroes", "monsters"]);
    expect(resource.items.map((item) => item.id)).toEqual(["a", "b", "duplicate"]);

    const selected = toggleSelectionBranch(resource, new Set(["outside"]), true);
    expect([...selected].sort()).toEqual(["a", "b", "outside"]);
    expect(selectionTreeCounts(resource, selected)).toEqual({ selected: 2, total: 2 });

    const cleared = toggleSelectionBranch(resource, selected, false);
    expect([...cleared]).toEqual(["outside"]);
  });
});
