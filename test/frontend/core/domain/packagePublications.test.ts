import { describe, expect, it } from "vitest";
import {
  packagePublication,
  packagePublicationGroups,
  packagePublicationPartLabel,
} from "../../../../src-ui/core/domain/packagePublications";

const info = {
  title: "星空作品",
  description: "完整说明",
  readme: "先备份\n再使用",
  parts: [
    { id: "base", title: "基础", description: "基础说明", parentId: "" },
    { id: "child", title: "附加", description: "附加说明", parentId: "base" },
    { id: "unused", title: "未选内容", description: "仍要展示", parentId: "" },
  ],
  images: [{ name: "封面.png", sha256: "a".repeat(64), bytes: 100 }],
};
const source = {
  author: "作者甲",
  authorUrls: ["https://example.test/author"],
  artist: "画师甲",
  artistUrls: ["https://example.test/artist"],
  sourceUrl: "https://example.test/work/1",
  version: "1.0",
  publication: info,
  partId: "base",
};
function row(id: string, partId = "base") {
  return {
    id,
    meta: {
      canonical: "same-slot",
      sourceName: id + ".png",
      provenance: { ...source, partId },
    },
  };
}

describe("包级作品资料分组", () => {
  it("归一读取队列、导出文件及库候选来源，并成对保留当前 partId", () => {
    for (const input of [
      row("queue"),
      { id: "export", provenance: source },
      { id: "library", info: { provenance: source } },
    ]) {
      expect(packagePublication(input)).toEqual({
        info,
        source: {
          author: source.author,
          authorUrls: source.authorUrls,
          artist: source.artist,
          artistUrls: source.artistUrls,
          sourceUrl: source.sourceUrl,
          version: source.version,
        },
        partId: "base",
      });
    }
  });
  it("使用 nullish 优先级，不将其他层的作品或 partId 混入当前来源", () => {
    expect(
      packagePublication({
        meta: { provenance: { ...source, publication: null } },
        provenance: source,
      }),
    ).toBeUndefined();
    expect(
      packagePublication({
        meta: { provenance: null },
        provenance: { ...source, partId: "child" },
        info: { provenance: source },
      })?.partId,
    ).toBe("child");
    expect(
      packagePublication({
        meta: { provenance: { publication: info } },
        provenance: source,
      })?.partId,
    ).toBe("");
  });
  it("完整资料相同且字段顺序不同时仍归为同组，不按子包拆成多份作品", () => {
    const reordered = Object.fromEntries(Object.entries(info).reverse());
    const groups = packagePublicationGroups(
      [
        row("a"),
        {
          id: "b",
          provenance: { ...source, publication: reordered, partId: "child" },
        },
      ],
      new Set(["b"]),
    );
    expect(groups).toHaveLength(1);
    expect(groups[0].files.map((file) => file.partId)).toEqual([
      "base",
      "child",
    ]);
    expect(groups[0]).toMatchObject({ total: 2, selected: 1 });
  });
  it.each(["description", "readme", "parts", "images"])(
    "相同标题但 %s 不同的作品不合并",
    (field) => {
      const changed = {
        ...info,
        [field]: field === "parts" || field === "images" ? [] : "不同内容",
      };
      expect(
        packagePublicationGroups(
          [
            row("a"),
            { id: "b", provenance: { ...source, publication: changed } },
          ],
          new Set(),
        ),
      ).toHaveLength(2);
    },
  );
  it.each([
    "author",
    "artist",
    "authorUrls",
    "artistUrls",
    "sourceUrl",
    "version",
  ])("相同资料但来源身份 %s 不同不能混合", (field) => {
    const different = {
      ...source,
      [field]: field.endsWith("Urls")
        ? ["https://example.test/other"]
        : "其他来源",
    };
    expect(
      packagePublicationGroups(
        [row("a"), { id: "b", provenance: different }],
        new Set(),
      ),
    ).toHaveLength(2);
  });
  it("按文件 id 统计同槽候选，重复引用同一 id 不重复计数", () => {
    const groups = packagePublicationGroups(
      [row("a"), row("b"), row("a")],
      new Set(["b", "hidden"]),
    );
    expect(groups[0]).toMatchObject({ total: 2, selected: 1 });
    expect(groups[0].files.map((file) => file.id)).toEqual(["a", "b"]);
    expect(groups[0].parts.find((part) => part.id === "base")).toMatchObject({
      total: 2,
      selected: 1,
    });
  });
  it("未选文件、空子包、主包和未知 partId 均保留，统计为直接归属", () => {
    const group = packagePublicationGroups(
      [row("a"), row("b", "child"), row("main", ""), row("unknown", "lost")],
      new Set(["b"]),
    )[0];
    expect(group).toMatchObject({ total: 4, selected: 1 });
    expect(
      group.parts.map((part) => [part.id, part.total, part.selected]),
    ).toEqual([
      ["", 1, 0],
      ["base", 1, 0],
      ["child", 1, 1],
      ["unused", 0, 0],
      ["lost", 1, 0],
    ]);
    expect(group.parts.at(-1)?.label).toBe("未知子包（lost）");
    expect(packagePublicationPartLabel(info, "child")).toBe(
      "主包 / 基础 / 附加",
    );
  });
  it("选择变化只重算计数，不改写来源、partId 或输入集合", () => {
    const rows = [row("a"), row("b", "child")];
    const original = structuredClone(rows);
    const selected = new Set(["a"]);
    const first = packagePublicationGroups(rows, selected)[0];
    const next = packagePublicationGroups(rows, new Set())[0];
    expect(first.key).toBe(next.key);
    expect(first.selected).toBe(1);
    expect(next.selected).toBe(0);
    expect(rows).toEqual(original);
    expect(selected).toEqual(new Set(["a"]));
  });
  it("无作品资料时不伪造作品；缺省字段可用于旧资料", () => {
    expect(
      packagePublicationGroups(
        [null, {}, { id: "old", provenance: { author: "旧作者" } }],
        new Set(),
      ),
    ).toEqual([]);
    expect(
      packagePublication({ provenance: { publication: { title: "旧作品" } } })
        ?.info,
    ).toEqual({
      title: "旧作品",
      description: "",
      readme: "",
      parts: [],
      images: [],
    });
  });
});
