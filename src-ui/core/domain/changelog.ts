// 解析仓库更新记录及变更类型，不另行维护展示文案。修改日期：2026-11-28。
export type ChangelogCategory = "added" | "changed" | "fixed";

export type ChangelogRelease = {
  version: string;
  date: string;
  notes: { text: string; category: ChangelogCategory }[];
};

const releaseHeading = /^##\s+([0-9][^\s（]*)(?:（([^）]+)）)?\s*$/;
const categories: Record<string, ChangelogCategory> = {
  新增: "added",
  修改: "changed",
  改进: "changed",
  修复: "fixed",
};

/** 保留版本顺序、日期与正文；显式分类优先，旧条目仅按行首明确动词推断。 */
export function parseChangelog(source: string): ChangelogRelease[] {
  const releases: ChangelogRelease[] = [];
  let current: ChangelogRelease | undefined;
  let category: ChangelogCategory | undefined;
  const finish = () => {
    if (current?.notes.length) releases.push(current);
    current = undefined;
    category = undefined;
  };

  for (const line of source.split(/\r?\n/)) {
    const heading = releaseHeading.exec(line.trim());
    if (heading) {
      finish();
      current = {
        version: heading[1],
        date: heading[2] || "日期未记录",
        notes: [],
      };
      continue;
    }
    const section = /^###\s+(.+?)\s*$/.exec(line.trim());
    if (current && section) {
      category = categories[section[1]];
      continue;
    }
    if (current && line.startsWith("- ")) {
      const note = line.slice(2).trim();
      if (note) {
        const inferred = /^(新增|增加|添加|支持)/.test(note)
          ? "added"
          : /^(修正|修复|修补)/.test(note)
            ? "fixed"
            : "changed";
        current.notes.push({ text: note, category: category ?? inferred });
      }
    }
  }

  finish();
  return releases;
}
