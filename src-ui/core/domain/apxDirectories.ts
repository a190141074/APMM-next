// APX 目录策略只解释用户选择，实际路径探测与持久化由后端负责。
// 修改日期：2026-12-08。合并等价路径，并关联同一游戏安装的根目录和 Data。
export type DirectoryDefaultPolicy = "ask" | "keep" | "repair";
export type DirectoryChoice = "keep" | "once";
export type DirectoryRepairInput = { which: string; paths: string[] };
export type DirectoryRepairPlan = {
  apply: { which: string; path: string }[];
  choices: { which: string; paths: string[] }[];
  missing: string[];
  linkedData?: Record<string, string>;
};

function pathIdentity(path: string): string {
  return path
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .replace(/\/$/, "")
    .toLowerCase();
}

export function shouldConfirmManualDirectory(
  policy: string | null | undefined,
): boolean {
  return (policy || "ask") === "ask";
}

/** 返回手动选择后需要保存的路径策略；repair 由软件升级时自动重查。 */
export function manualDirectoryPolicy(
  policy: string | null | undefined,
  choice: DirectoryChoice | undefined,
): DirectoryChoice | undefined {
  if (choice) return choice;
  return policy === "keep" ? "keep" : undefined;
}

/** 唯一候选直接修复；多候选保留给用户选择，空结果报告为缺失。 */
export function planDirectoryRepair(
  inputs: DirectoryRepairInput[],
): DirectoryRepairPlan {
  const plan: DirectoryRepairPlan = { apply: [], choices: [], missing: [] };
  const normalized = inputs.map(({ which, paths }) => {
    const seen = new Set<string>();
    return {
      which,
      paths: paths.filter((path) => {
        const key = pathIdentity(path);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      }),
    };
  });
  // 同一安装的根目录与 Data 必须成对使用，不能让两次独立选择混成两个安装。
  const roots = normalized.find(({ which }) => which === "root")?.paths || [];
  const dataPaths =
    normalized.find(({ which }) => which === "data")?.paths || [];
  const links = roots.map((root) => ({
    root,
    matches: dataPaths.filter((data) => {
      const normalizedData = pathIdentity(data);
      return (
        normalizedData.slice(0, normalizedData.lastIndexOf("/")) ===
        pathIdentity(root)
      );
    }),
  }));
  const linked =
    roots.length > 1 && links.every(({ matches }) => matches.length === 1);
  if (linked)
    plan.linkedData = Object.fromEntries(
      links.map(({ root, matches }) => [root, matches[0]]),
    );
  for (const { which, paths } of normalized) {
    if (linked && which === "data") continue;
    const unique =
      which === "data" && roots.length === 1 && links[0].matches.length === 1
        ? links[0].matches
        : paths;
    if (unique.length === 1) plan.apply.push({ which, path: unique[0] });
    else if (unique.length > 1) plan.choices.push({ which, paths: unique });
    else plan.missing.push(which);
  }
  return plan;
}

/** 选择根目录后，提交同一安装的 Data；选择不完整时不产生写入。 */
export function selectedDirectoryRepairs(
  plan: Pick<DirectoryRepairPlan, "choices" | "linkedData">,
  selected: Record<string, string | undefined>,
): { which: string; path: string }[] | null {
  const result = [];
  for (const { which, paths } of plan.choices) {
    const path = selected[which];
    if (!path || !paths.includes(path)) return null;
    result.push({ which, path });
  }
  const data = selected.root && plan.linkedData?.[selected.root];
  if (data) result.push({ which: "data", path: data });
  return result;
}
