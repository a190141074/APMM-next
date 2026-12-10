// Modified by OpenAI - 2026-12-10
// 公共目录更新应立即参与分类与工作台范围判断。创建日期：2026-12-10。
import { expect, it } from "vitest";
import { registeredCategory } from "../../../../src-ui/core/domain/resources";
import {
  assetDefaultCategory,
  assetRequiresDiscovery,
  splitAssetDiscoveryQueries,
} from "../../../../src-ui/core/domain/assetWorkbench";
import type { ResourceRecord } from "../../../../src-ui/core/ipc/generated/ResourceRecord";
import { classifyImageRow } from "../../../../src-ui/core/domain/importClassification";

const sections = [
  { key: "new_part", label: "新部位", category: "new_category" },
];

it("分类使用当前快照的注册分类，保留展示归属", () => {
  const row = {
    section: "card",
    category: "heroes",
    registeredCategory: "monsters",
  } as unknown as ResourceRecord;
  expect(registeredCategory(row)).toBe("monsters");
  expect(row.category).toBe("heroes");
});

it("新部位通过当前目录识别，不要求存在原图", () => {
  expect(assetDefaultCategory("new_category", sections)).toBe("new_category");
  expect(assetRequiresDiscovery([{ sections: ["new_part"] }], sections)).toBe(
    false,
  );
  expect(
    splitAssetDiscoveryQueries(
      [{ sections: ["new_part", "unseen"] }],
      sections,
    ),
  ).toEqual([{ sections: ["new_part"] }, { sections: ["unseen"] }]);
});

it("切换目录后旧部位只能按新快照的注册状态判断", () => {
  expect(assetRequiresDiscovery([{ sections: ["card"] }], sections)).toBe(true);
  expect(assetDefaultCategory("heroes", sections)).toBe("");
});
it("手工选择归属保持公共目录修订且不更改来源图片身份", () => {
  const image = { hash: "hash-a", meta: { canonical: "source" } };
  const row = {
    entityId: "307",
    section: "new_part",
    canonical: "new_307",
    files: [],
  } as unknown as ResourceRecord;
  const classified = classifyImageRow(image, row, "catalog-b");
  expect(classified.target).toEqual({
    heroId: "307",
    sectionKey: "new_part",
    canonical: "new_307",
    catalogRevision: "catalog-b",
  });
  expect(classified.originalMeta).toEqual({ canonical: "source" });
  expect(image.meta).toEqual({ canonical: "source" });
});
