// 更新日志默认只呈现最近三个版本，历史展开由浏览器验收覆盖。修改日期：2026-11-28。
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import changelog from "../../../CHANGELOG.md?raw";
import { parseChangelog } from "../../../src-ui/core/domain/changelog";

vi.mock("../../../src-ui/shared/Ui", () => ({
  Modal: ({ open, children }: { open: boolean; children: ReactNode }) =>
    open ? <div>{children}</div> : null,
}));

import { ChangelogDialog } from "../../../src-ui/modules/ChangelogDialog";

describe("更新记录弹窗", () => {
  it("初次打开仅展示最近三版并提供准确的历史数量", () => {
    const releases = parseChangelog(changelog);
    expect(releases.length).toBeGreaterThan(3);
    const html = renderToStaticMarkup(
      <ChangelogDialog open onClose={() => {}} />,
    );
    expect(html.match(/class="changelog-release"/g)).toHaveLength(3);
    for (const release of releases.slice(0, 3))
      expect(html).toContain(`<h3>v${release.version}</h3>`);
    expect(html).not.toContain(`<h3>v${releases[3].version}</h3>`);
    expect(html).toContain(`还有 ${releases.length - 3} 个更早的版本`);
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain("关闭");
  });

  it("每条记录保留正文和对应的变更分类", () => {
    const html = renderToStaticMarkup(
      <ChangelogDialog open onClose={() => {}} />,
    );
    const notes = parseChangelog(changelog)
      .slice(0, 3)
      .flatMap((release) => release.notes);
    expect(html.match(/class="changelog-category /g)).toHaveLength(
      notes.length,
    );
    expect(html).toContain("新增");
    expect(html).toContain("修改");
  });

  it("关闭时不渲染版本内容", () => {
    expect(
      renderToStaticMarkup(<ChangelogDialog open={false} onClose={() => {}} />),
    ).toBe("");
  });
});
