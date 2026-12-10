// Modified by OpenAI - 2026-12-10
// 明确落点固定选择时的公共目录，只有空白落点需要查询完整目录。修改于 2026-12-10。
import type { ImageDropMatch } from "../ipc/generated/ImageDropMatch";
import type { ResourceRecord } from "../ipc/generated/ResourceRecord";
import type { ImportTarget } from "./packages";
import { uniquePackages } from "./packages";
import matchingRules from "../../../config/matching-rules.json";
import {
  matchPlayerResource,
  type MatchingRules,
  type MatchResult,
} from "./resourceMatching";

export type DropEvent = {
  type: "enter" | "over" | "leave" | "drop";
  paths?: string[];
  position?: { x: number; y: number };
};
export type DropTarget = ImportTarget | { temporary: true };
export type DropMatchDiagnostic = MatchResult & {
  path: string;
  assignedBy: "matching" | "selection";
};
export type DropResult = {
  file: string;
  ok: boolean;
  duplicate: boolean;
  applied: boolean;
  applyError?: string | null;
  reason?: string | null;
};
/** 明确落点固定完整槽位与目录修订，原图是否已提取不影响导入资格。 */
export function rowTarget(
  row: ResourceRecord,
  catalogRevision?: string,
): ImportTarget | undefined {
  return row.applicationSlot && row.section !== "temporary"
    ? {
        heroId: row.entityId,
        sectionKey: row.section,
        canonical: row.canonical,
        ...(catalogRevision ? { catalogRevision } : {}),
      }
    : undefined;
}
export function planDrop(
  paths: string[],
  matches: ImageDropMatch[],
  landing?: ImportTarget,
  resources: ResourceRecord[] = [],
  matching: MatchingRules = matchingRules,
  catalogRevision?: string,
) {
  const pathKey = (path: string) => path.replaceAll("\\", "/").toLowerCase();
  const unique = [...new Map(paths.map((p) => [pathKey(p), p])).values()];
  const images = unique.filter((p) => /\.png$/i.test(p));
  const other = {
    packages: uniquePackages(unique),
    unsupported: unique.filter((p) => !/\.(png|apmod)$/i.test(p)),
  };
  const diagnostics: DropMatchDiagnostic[] = [];
  if (landing)
    return {
      ...other,
      known: images,
      unknown: [] as string[],
      targets: Object.fromEntries(images.map((path) => [path, landing])),
      diagnostics,
    };
  const rules = new Map(matches.map((m) => [pathKey(m.path), m.target]));
  const candidates = images.some((path) => rules.get(pathKey(path)) === null)
    ? resources.filter(
        (row) => row.applicationSlot && row.section !== "temporary",
      )
    : [];
  const matchRows = candidates.map((row) => ({
    key: row.key,
    canonical: row.canonical,
    section: row.section,
    entityId: row.entityId,
    variantKey: row.variantKey,
    name: row.entityName,
    aliases: row.aliases,
  }));
  const targets: Record<string, ImportTarget> = {};
  const known: string[] = [],
    unknown: string[] = [];
  for (const path of images) {
    const rule = rules.get(pathKey(path));
    // 空白落点先用完整文件名规则，只有后端明确返回未知时才运行智能匹配。
    const smart =
      rule === null
        ? matchPlayerResource(
            {
              canonical: path
                .split(/[\\/]/)
                .pop()!
                .replace(/\.png$/i, ""),
            },
            matchRows,
            matching,
          )
        : undefined;
    const matched = smart?.key
      ? candidates.find((row) => row.key === smart.key)
      : undefined;
    const target = rule
      ? {
          heroId: rule.heroId,
          sectionKey: rule.sectionKey,
          canonical: rule.canonical,
          ...(catalogRevision ? { catalogRevision } : {}),
        }
      : matched
        ? rowTarget(matched, catalogRevision)
        : undefined;
    if (smart)
      diagnostics.push({
        ...smart,
        path,
        assignedBy: matched ? "matching" : "selection",
      });
    if (target) {
      known.push(path);
      targets[path] = target;
    } else unknown.push(path);
  }
  return {
    known,
    unknown,
    targets,
    diagnostics,
    ...other,
  };
}

/** 只解释空白落点的智能匹配结果。 */
export function dropMatchingMessage(diagnostic: DropMatchDiagnostic): string {
  const name = diagnostic.path.split(/[\\/]/).pop() || diagnostic.path;
  if (diagnostic.status === "matched") return `${name}：已唯一匹配资源`;
  if (diagnostic.status === "rejected")
    return `${name}：维护规则拒绝自动匹配，请选择归属`;
  const reason =
    diagnostic.status === "ambiguous"
      ? `${diagnostic.candidates.length} 个候选符合匹配规则`
      : "未找到唯一匹配";
  return `${name}：${reason}，请继续选择归属`;
}
export function dropSummary(results: DropResult[]) {
  const count = {
    imported: results.filter((r) => r.ok && !r.duplicate).length,
    duplicate: results.filter((r) => r.ok && r.duplicate).length,
    failed: results.filter((r) => !r.ok).length,
    applied: results.filter((r) => r.applied).length,
    applyFailed: results.filter((r) => r.ok && r.applyError).length,
  };
  return `新入库 ${count.imported} · 重复 ${count.duplicate} · 导入失败 ${count.failed} · 已应用 ${count.applied} · 应用失败 ${count.applyFailed}`;
}
