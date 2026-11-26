import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ResourceRecord } from "../../../src-ui/core/ipc/generated/ResourceRecord";
import {
  importCandidateGroups,
  type ImportConflictRow,
} from "../../../src-ui/core/domain/importConflicts";
import { ImportConflictDetails } from "../../../src-ui/modules/ImportConflictDetails";

const resource = {
  key: "portrait/hero_101",
  entityId: "101",
  entityName: "角色甲",
  section: "portrait",
  canonical: "hero_101",
  resourceLabel: "立绘",
  applicationSlot: "hero_101.png",
  files: [
    { hash: "old-hash", sourceName: "已有候选.png", path: "vault/old.png" },
  ],
  activeHash: "old-hash",
  disabled: false,
} as ResourceRecord;
const meta = {
  entityId: "101",
  sectionKey: "portrait",
  canonical: "hero_101",
  sourceName: "新候选.png",
};
function render(
  rows: ImportConflictRow[],
  props: {
    disabled?: boolean;
    onReview?: (next: Set<string>) => Promise<void>;
  } = {},
) {
  return renderToStaticMarkup(
    <ImportConflictDetails
      group={importCandidateGroups(rows, [resource])[0]}
      rows={rows}
      selected={new Set(rows.map((r) => r.id))}
      onSelect={() => {}}
      onLocate={() => {}}
      {...props}
    />,
  );
}

describe("就地候选明细", () => {
  it("并列显示真实已有候选、本次同槽候选、摘要和完整资源身份", () => {
    const html = render([
      { id: "incoming", status: "conflict", hash: "new-hash", meta },
    ]);
    for (const text of [
      "已有候选.png",
      "当前应用",
      "新候选.png",
      "new-hash",
      "old-hash",
      "portrait/hero_101",
      "hero_101.png",
      "同槽新候选（可导入）",
      "定位此条目",
      "从本次选择移除",
      "本次仅采用此项",
    ])
      expect(html).toContain(text);
    expect(html).not.toContain("无法导入");
    expect(html).toContain("尚未接入会话重新预检");
  });
  it("错误和上次处理原因保持可见，重复采用按钮禁用，已完成项不提供改写", () => {
    const html = render([
      {
        id: "bad",
        status: "error",
        error: "PNG 损坏",
        meta,
        result: { ok: false, reason: "来源变化" },
      },
      { id: "dup", status: "duplicate", meta },
      { id: "done", phase: "completed", meta },
    ]);
    expect(html).toContain("PNG 损坏");
    expect(html).toContain("来源变化");
    expect(html).toContain("相同文件（重复）");
    expect(html).toContain("决定已锁定");
    expect((html.match(/disabled="">本次仅采用此项/g) || []).length).toBe(2);
    expect((html.match(/从本次选择移除/g) || []).length).toBe(2);
  });
  it("父层忙碌时锁住处理和重新预检入口", () => {
    const html = render([{ id: "new", status: "new", meta }], {
      disabled: true,
      onReview: async () => {},
    });
    for (const label of [
      "定位此条目",
      "从本次选择移除",
      "本次仅采用此项",
      "重新预检本次选择",
    ])
      expect(html).toContain('disabled="">' + label);
  });
});
