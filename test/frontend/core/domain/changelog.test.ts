// 更新记录保留版本事实，并依据明确章节或行首动词展示变更类型。修改日期：2026-11-28。
import { describe, expect, it } from "vitest";
import { parseChangelog } from "../../../../src-ui/core/domain/changelog";

describe("更新日志解析", () => {
  it("按源文件顺序保留版本、日期和每条更新说明", () => {
    const source = [
      "# 更新日志",
      "",
      "## 0.4.20（未发布）",
      "",
      "- 工坊卡片按窗口宽度自动排布。",
      "- 插件市场识别签名 ZIP。",
      "",
      "## 0.4.19（2026-11-26）",
      "",
      "- 添加资源工作台。",
    ].join("\n");

    expect(parseChangelog(source)).toEqual([
      {
        version: "0.4.20",
        date: "未发布",
        notes: [
          { text: "工坊卡片按窗口宽度自动排布。", category: "changed" },
          { text: "插件市场识别签名 ZIP。", category: "changed" },
        ],
      },
      {
        version: "0.4.19",
        date: "2026-11-26",
        notes: [{ text: "添加资源工作台。", category: "added" }],
      },
    ]);
  });

  it("显式分类章节优先于行首文字，不改写正文", () => {
    const source = [
      "## 0.4.20（未发布）",
      "### 新增",
      "- 点击版本号可查看记录。",
      "### 修改",
      "- 支持在已有界面收起历史。",
      "### 修复",
      "- 窄窗口不再产生横向滚动。",
    ].join("\n");
    expect(parseChangelog(source)[0].notes).toEqual([
      { text: "点击版本号可查看记录。", category: "added" },
      { text: "支持在已有界面收起历史。", category: "changed" },
      { text: "窄窗口不再产生横向滚动。", category: "fixed" },
    ]);
  });

  it("旧记录只按行首明确动词分类，其余保守显示修改", () => {
    const notes = [
      "新增图片查看。",
      "增加只读总览。",
      "支持离线导入。",
      "添加资源入口。",
      "修正显示宽度。",
      "修复候选丢失。",
      "修补窗口边界。",
      "资源页新增定位入口。",
      "完善同步流程。",
    ];
    const parsed = parseChangelog(
      "## 0.4.19（2026-11-26）\n" + notes.map((note) => "- " + note).join("\n"),
    )[0];
    expect(parsed.notes.map((note) => note.text)).toEqual(notes);
    expect(parsed.notes.map((note) => note.category)).toEqual([
      "added",
      "added",
      "added",
      "added",
      "fixed",
      "fixed",
      "fixed",
      "changed",
      "changed",
    ]);
  });

  it("新版本和未知章节不沿用上一章节的分类", () => {
    const parsed = parseChangelog(
      [
        "## 0.4.20（未发布）",
        "### 修复",
        "- 调整窗口。",
        "### 其他",
        "- 增加入口。",
        "## 0.4.19",
        "- 调整列表。",
      ].join("\n"),
    );
    expect(parsed[0].notes[1].category).toBe("added");
    expect(parsed[1]).toEqual({
      version: "0.4.19",
      date: "日期未记录",
      notes: [{ text: "调整列表。", category: "changed" }],
    });
  });

  it("忽略没有版本标题或有效条目的内容", () => {
    expect(
      parseChangelog(
        ["# 更新日志", "", "一些说明", "", "## 0.4.20（未发布）"].join("\n"),
      ),
    ).toEqual([]);
  });
});
