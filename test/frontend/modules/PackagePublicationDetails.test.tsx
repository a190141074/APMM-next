import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
vi.mock("../../../src-ui/core/services/publication", () => ({
  publicationService: { image: vi.fn() },
}));
import { PackagePublicationDetails } from "../../../src-ui/modules/PackagePublicationDetails";

const publication = {
  title: "作品同名",
  description: "<b>这是一段纯文本</b>",
  readme: "先阅读\n<script>不要执行</script>",
  parts: [
    { id: "base", title: "基础包", parentId: "", description: "基础使用说明" },
    {
      id: "extra",
      title: "附加包",
      parentId: "base",
      description: "未选资源仍保留的说明",
    },
  ],
  images: [
    { name: "封面.png", sha256: "a".repeat(64), bytes: 12 },
    { name: "附图.png", sha256: "b".repeat(64), bytes: 13 },
  ],
};
const provenance = {
  author: "作者甲",
  authorUrls: ["https://example.test/author"],
  artist: "画师甲",
  artistUrls: ["https://example.test/artist"],
  sourceUrl: "https://example.test/work",
  version: "2.0",
  publication,
};
const rows = [
  {
    id: "one",
    meta: {
      sourceName: "第一候选.png",
      canonical: "same",
      provenance: { ...provenance, partId: "base" },
    },
  },
  {
    id: "two",
    meta: {
      sourceName: "第二候选.png",
      canonical: "same",
      provenance: { ...provenance, partId: "extra" },
    },
  },
];

describe("包级作品展示", () => {
  it("展示完整作品、署名出处、全组/已选和逐文件子包归属，未选仍可阅读", () => {
    const html = renderToStaticMarkup(
      <PackagePublicationDetails rows={rows} selected={new Set(["one"])} />,
    );
    for (const value of [
      "作者甲",
      "画师甲",
      "https://example.test/author",
      "https://example.test/artist",
      "https://example.test/work",
      "2.0",
      "全组 2",
      "已选 1",
      "已选 0 / 共 1 个资源",
      "one",
      "two",
      "第一候选.png",
      "第二候选.png",
      "基础包",
      "附加包",
      "主包 / 基础包 / 附加包",
      "未选资源仍保留的说明",
      "查看主包与完整结构",
    ])
      expect(html).toContain(value);
    expect(html).toContain("&lt;b&gt;这是一段纯文本&lt;/b&gt;");
    expect(html).toContain("&lt;script&gt;不要执行&lt;/script&gt;");
    expect(html).not.toContain("<script>");
    expect(html).toContain('class="publication-images"');
    expect(html.match(/图片载入中/g)).toHaveLength(2);
  });
  it("所有文件取消选择后，作品、未选文件及说明仍完整保留", () => {
    const html = renderToStaticMarkup(
      <PackagePublicationDetails rows={rows} selected={new Set()} />,
    );
    expect(html).toContain("已选 0 / 全组 2 个资源");
    expect(html).toContain("第二候选.png");
    expect(html).toContain("未选资源仍保留的说明");
  });
  it("相同标题但不同来源的作品分开显示，不挑一份覆盖其他作品", () => {
    const html = renderToStaticMarkup(
      <PackagePublicationDetails
        rows={[
          ...rows,
          {
            id: "other",
            provenance: {
              ...provenance,
              sourceUrl: "https://example.test/other",
              partId: "",
            },
          },
        ]}
        selected={new Set(["other"])}
      />,
    );
    expect(html.match(/class="package-publication-panel"/g)).toHaveLength(2);
    expect(html).toContain("https://example.test/other");
    expect(html).toContain("已选 1 / 全组 1 个资源");
  });
  it("旧包没有作品资料时不占展示空间", () => {
    expect(
      renderToStaticMarkup(
        <PackagePublicationDetails
          rows={[{ id: "old", provenance: { author: "旧作者" } }]}
          selected={new Set()}
        />,
      ),
    ).toBe("");
  });
});
