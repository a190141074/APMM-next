// 拖入按完整目录规则、明确落点、未知归属依次分流，页面筛选不参与判断。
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
  assignedBy: "matching" | "landing" | "selection";
};
export type DropResult = {
  file: string;
  ok: boolean;
  duplicate: boolean;
  applied: boolean;
  applyError?: string | null;
  reason?: string | null;
};
export function rowTarget(row: ResourceRecord): ImportTarget | undefined {
  return row.applicationSlot && row.section !== "temporary"
    ? {
        heroId: row.entityId,
        sectionKey: row.section,
        canonical: row.canonical,
      }
    : undefined;
}
export function planDrop(
  paths: string[],
  matches: ImageDropMatch[],
  landing?: ImportTarget,
  resources: ResourceRecord[] = [],
  matching: MatchingRules = matchingRules,
) {
  const pathKey = (path: string) => path.replaceAll("\\", "/").toLowerCase();
  const unique = [...new Map(paths.map((p) => [pathKey(p), p])).values()];
  const rules = new Map(matches.map((m) => [pathKey(m.path), m.target]));
  const candidates = resources.filter(
    (row) => row.applicationSlot && row.section !== "temporary",
  );
  const matchRows = candidates.map((row) => ({
    key: row.key,
    canonical: row.canonical,
    section: row.section,
    entityId: row.entityId,
    variantKey: row.variantKey,
    name: row.entityName,
    aliases: row.aliases,
  }));
  const images = unique.filter((p) => /\.png$/i.test(p));
  const targets: Record<string, ImportTarget> = {};
  const known: string[] = [],
    unknown: string[] = [];
  const diagnostics: DropMatchDiagnostic[] = [];
  for (const path of images) {
    const rule = rules.get(pathKey(path));
    // 后端完整文件名规则永远优先；没有返回结果时也不猜测请求是否完成。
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
        }
      : matched
        ? rowTarget(matched)
        : smart?.status === "rejected"
          ? undefined
          : landing;
    if (smart)
      diagnostics.push({
        ...smart,
        path,
        assignedBy: matched ? "matching" : target ? "landing" : "selection",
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
    packages: uniquePackages(unique),
    unsupported: unique.filter((p) => !/\.(png|apmod)$/i.test(p)),
  };
}

/** 诊断区分智能命中、玩家明确落点和待选择，不把人工消歧描述为智能成功。 */
export function dropMatchingMessage(diagnostic: DropMatchDiagnostic): string {
  const name = diagnostic.path.split(/[\\/]/).pop() || diagnostic.path;
  if (diagnostic.status === "matched") return `${name}：已唯一匹配资源`;
  if (diagnostic.status === "rejected")
    return `${name}：维护规则拒绝自动匹配，请选择归属`;
  const reason =
    diagnostic.status === "ambiguous"
      ? `${diagnostic.candidates.length} 个候选符合匹配规则`
      : "未找到唯一匹配";
  return `${name}：${reason}，${diagnostic.assignedBy === "landing" ? "由明确落点指定归属" : "请继续选择归属"}`;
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
