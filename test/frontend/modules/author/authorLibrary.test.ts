// 共享路径和哈希不能替代槽位身份；分支勾选及提交清单必须保持独立 canonical。
import { describe, expect, it } from "vitest";
import { authorLibraryItems } from "../../../../src-ui/modules/author/authorLibrary";
import {
  buildSelectionTree,
  toggleSelectionBranch,
} from "../../../../src-ui/core/domain/selectionTree";
import type { ResourceRecord } from "../../../../src-ui/core/ipc/generated/ResourceRecord";

describe("作者库共享文件选择", () => {
  it("共享哈希跨槽位保留两个独立叶项，勾选一个分支只提交该槽位", () => {
    const resources = ["UT_HandCard_10007", "UT_HandCard_10008"].map(
      (canonical, index) =>
        ({
          key: `hand_card/${canonical}`,
          category: "cards",
          entityId: String(10007 + index),
          entityName: `卡牌${index}`,
          section: "hand_card",
          sectionLabel: "卡面",
          canonical,
          resourceLabel: canonical,
          files: [
            {
              hash: "shared-hash",
              path: "/vault/shared.png",
              sourceName: "同名.png",
            },
          ],
        }) as ResourceRecord,
    );
    const items = authorLibraryItems(resources);
    expect(new Set(items.map((item) => item.id)).size).toBe(2);
    expect(items.map((item) => item.value.path)).toEqual([
      "/vault/shared.png",
      "/vault/shared.png",
    ]);
    const tree = buildSelectionTree(items);
    const selected = toggleSelectionBranch(
      tree.children[0].children[1],
      new Set(),
      true,
    );
    expect(selected.size).toBe(1);
    expect(
      items
        .filter((item) => selected.has(item.id))
        .map((item) => item.value.canonical),
    ).toEqual(["UT_HandCard_10008"]);
    const all = toggleSelectionBranch(tree.children[0], selected, true);
    expect(
      items
        .filter((item) => all.has(item.id))
        .map((item) => item.value.canonical),
    ).toEqual(["UT_HandCard_10007", "UT_HandCard_10008"]);
  });
});
