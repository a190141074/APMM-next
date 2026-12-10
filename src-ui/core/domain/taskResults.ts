// 结果只解释已核对的返回契约；任务终态、入库与应用分别结算。
// 修改于 2026-11-28：显示资产整理索引和清理暂存阶段。
// 修改日期：2026-12-08。后台 APX 缓存复用插件结果契约。
// Modified by OpenAI - 2026-12-09。查重跳过计数和已提交后的收尾警告分别展示。
// Modified by OpenAI - 2026-12-10。缓存结果只解释缓存回执，旧历史的安装诊断不参与缓存反馈。
import type { TaskSnapshot } from "../ipc/generated/TaskSnapshot";

export type ResultTone = "neutral" | "success" | "warning" | "danger";
export type ResultItem = {
  key: string;
  name: string;
  category: string;
  phase: string;
  reason: string;
  attention: boolean;
  identity: [string, string][];
};
export type TaskResult = {
  known: boolean;
  heading: string;
  tone: ResultTone;
  facts: [string, string][];
  notes: string[];
  items: ResultItem[];
};
type RecordValue = Record<string, unknown>;
const record = (value: unknown): RecordValue | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as RecordValue)
    : undefined;
const text = (value: unknown) =>
  typeof value === "string" ? value.trim() : "";
const count = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const strings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((v) => typeof v === "string");

const phases: Record<string, string> = {
  prepare: "准备",
  queued: "排队",
  working: "处理",
  download: "下载",
  scan: "扫描",
  validate: "校验",
  "prepare-output": "整理映射与索引",
  cleanup: "清理暂存",
  verify: "校验",
  import: "导入",
  export: "导出",
  commit: "提交",
  committing: "提交中",
  copy: "复制",
  extract: "解压",
  install: "安装",
  restore: "还原",
  preview: "预览",
  complete: "处理结束",
  completed: "处理结束",
  done: "处理结束",
  failed: "失败",
  cancelled: "已取消",
  paused: "已暂停",
  interrupted: "中断",
  review: "待审查",
};
export const taskPhaseLabel = (phase: string) =>
  (Object.hasOwn(phases, phase) ? phases[phase] : phase) || "未提供阶段";

export function taskStatusFeedback(task: TaskSnapshot, result: TaskResult) {
  if (task.status === "completed") {
    if (result.tone === "danger")
      return { label: "处理结束 · 有失败", tone: "danger" };
    if (result.tone === "warning")
      return { label: "处理结束 · 需留意", tone: "warning" };
    return {
      label: "已完成",
      tone: result.tone === "success" ? "success" : "neutral",
    };
  }
  const labels: Record<string, string> = {
    running: "进行中",
    queued: "排队中",
    failed: "失败",
    cancelled: "已取消",
    paused: "已暂停",
  };
  return {
    label: Object.hasOwn(labels, task.status)
      ? labels[task.status]
      : task.status,
    tone: task.status === "failed" ? "danger" : "neutral",
  };
}

function identity(...sources: (RecordValue | undefined)[]): [string, string][] {
  const fields = [
    ["id", "条目 ID"],
    ["path", "来源路径"],
    ["file", "文件"],
    ["sourceName", "来源名称"],
    ["heroId", "实体 ID"],
    ["entityId", "实体 ID"],
    ["sectionKey", "部位"],
    ["canonical", "资源标识"],
    ["hash", "哈希"],
    ["relPath", "库内路径"],
  ];
  const result: [string, string][] = [];
  for (const [key, label] of fields) {
    for (const source of sources) {
      const value = text(source?.[key]);
      if (value && !result.some(([l, v]) => l === label && v === value))
        result.push([label, value]);
    }
  }
  return result;
}

function importItem(
  value: unknown,
  index: number,
  session: boolean,
  task: TaskSnapshot,
): ResultItem {
  const item = record(value);
  const result = session ? record(item?.result) : item;
  const row = session ? record(item?.row) : undefined;
  const meta = record(row?.meta);
  const phase = text(session ? item?.phase : "");
  const base = {
    key: String(index),
    name:
      text(result?.file) ||
      text(meta?.sourceName) ||
      text(row?.path) ||
      text(item?.id) ||
      `条目 ${index + 1}`,
    phase: phase ? taskPhaseLabel(phase) : "未提供逐项阶段",
    identity: identity(session ? item : undefined, row, meta, result),
  };
  if (session && item?.selected === false)
    return {
      ...base,
      category: "未选择",
      reason: "此项未选择，本轮未提交。",
      attention: false,
    };
  if (result?.ok === true) {
    const warning = text(result.applyError);
    const duplicate = result.duplicate === true;
    return {
      ...base,
      category: warning ? "应用未完成" : duplicate ? "重复跳过" : "已入库",
      reason: warning
        ? `${duplicate ? "候选已存在" : "已入库"}，应用未完成：${warning}`
        : duplicate
          ? "同部位候选已存在，未重复新增。"
          : result.applied === true
            ? "已入库并应用。"
            : "已入库；未返回已应用的确认。",
      attention: !!warning,
    };
  }
  if (result?.ok === false || (session && phase === "failed"))
    return {
      ...base,
      category: "导入失败",
      reason: text(result?.reason) || "后端未提供失败原因。",
      attention: true,
    };
  return {
    ...base,
    category: "未确认完成",
    attention: true,
    reason:
      text(result?.reason) ||
      (task.status === "cancelled"
        ? "任务已取消，后端未返回此项最终结果。"
        : "后端未返回此项的完成结果，请核对会话或资源页。"),
  };
}

function importResult(
  values: unknown[],
  session: boolean,
  task: TaskSnapshot,
): TaskResult {
  const items = values.map((v, i) => importItem(v, i, session, task));
  const groups = new Map<string, number>();
  for (const item of items)
    groups.set(item.category, (groups.get(item.category) || 0) + 1);
  const facts: [string, string][] = [["返回条目", String(items.length)]];
  let stored = 0,
    duplicate = 0;
  for (const value of values) {
    const item = record(value);
    if (session && item?.selected === false) continue;
    const result = session ? record(item?.result) : item;
    if (result?.ok === true) {
      if (result.duplicate === true) duplicate++;
      else stored++;
    }
  }
  if (stored) facts.push(["新增入库", String(stored)]);
  if (duplicate) facts.push(["重复跳过", String(duplicate)]);
  for (const category of ["未选择", "导入失败", "未确认完成", "应用未完成"]) {
    const n = groups.get(category);
    if (n) facts.push([category, String(n)]);
  }
  const failed = groups.has("导入失败");
  const warning = items.some((item) => item.attention);
  return {
    known: true,
    heading: failed
      ? "导入结果包含失败项"
      : warning
        ? "导入结果需核对"
        : "导入结果",
    tone: failed
      ? "danger"
      : warning
        ? "warning"
        : stored + duplicate > 0
          ? "success"
          : "neutral",
    facts,
    notes: groups.has("应用未完成")
      ? ["应用未完成的条目仍计入新增入库或重复跳过。"]
      : items.length
        ? []
        : ["后端返回空结果，未确认新增任何条目。"],
    items,
  };
}

/** 只按任务类型及已存在的字段适配，不按错误文本猜测失败类型。 */
export function describeTaskResult(task: TaskSnapshot): TaskResult {
  const value = task.result;
  const result = record(value);
  const model: TaskResult = {
    known: false,
    heading: "处理结果",
    tone: "neutral",
    facts: [],
    notes: [],
    items: [],
  };
  if (task.kind === "images-import" && Array.isArray(value))
    return importResult(value, false, task);
  if (task.kind === "import-session" && result && Array.isArray(result.items)) {
    const imported = importResult(result.items, true, task);
    if (text(result.id)) imported.facts.unshift(["会话 ID", text(result.id)]);
    if (text(result.state))
      imported.facts.push(["会话状态", taskPhaseLabel(text(result.state))]);
    if (count(result.revision))
      imported.facts.push(["会话修订号", String(result.revision)]);
    if (result.state !== "completed" && imported.tone !== "danger") {
      imported.tone = "warning";
      imported.notes.push("会话尚未全部完成，请继续核对会话。");
    }
    return imported;
  }
  const fact = (label: string, v: unknown) => {
    if (typeof v === "string" && v.trim()) model.facts.push([label, v]);
    else if (count(v)) model.facts.push([label, String(v)]);
  };
  if (task.kind === "candidate-similarity-scan" && result && count(result.scanned) && count(result.cached)) {
    model.known = true;
    model.heading = "相似查重结果";
    fact("检查候选", result.scanned);
    fact("复用指纹", result.cached);
    const skipped = count(result.skipped) ? result.skipped : Array.isArray(result.skipped) ? result.skipped.length : 0;
    if (skipped) {
      fact("未能检查", skipped);
      model.tone = "warning";
      if (Array.isArray(result.skipped)) model.notes.push(...result.skipped.filter((v): v is string => typeof v === "string"));
      else model.notes.push("具体跳过原因可在相似查重窗口中查看。");
    }
    model.notes.push("查重只生成对比结果，没有清理或应用文件。");
    return model;
  }
  if (task.kind === "candidate-similarity-clean" && result && strings(result.removedIds) && strings(result.notProcessed) && Array.isArray(result.errors)) {
    model.known = true;
    model.heading = "相似候选回收结果";
    fact("已移入回收站", result.removedIds.length);
    fact("失败", result.errors.length);
    fact("未处理", result.notProcessed.length);
    const warnings = Array.isArray(result.warnings) ? result.warnings : [];
    if (warnings.length) fact("收尾警告", warnings.length);
    model.tone = result.errors.length || result.notProcessed.length || warnings.length ? "warning" : "success";
    model.items = result.errors.map((value, index) => {
      const error = record(value);
      return { key: String(index), name: text(error?.id), category: "回收未完成", phase: "回收", reason: text(error?.reason) || "未提供原因", attention: true, identity: [["候选 ID", text(error?.id)]] };
    });
    model.items.push(...warnings.map((value, index): ResultItem => {
      const warning = record(value);
      return { key: "warning-" + index, name: text(warning?.id), category: "收尾待核对", phase: "回收", reason: text(warning?.reason) || "候选已移入回收站，收尾仍需核对", attention: true, identity: [["候选 ID", text(warning?.id)]] };
    }));
    model.notes.push("已回收候选可以从设置中的候选回收记录恢复；未处理项需要重新核对后选择。");
    return model;
  }
  if (
    ["package-commit", "workshop-install"].includes(task.kind) &&
    count(value)
  ) {
    model.known = true;
    model.heading =
      task.kind === "package-commit" ? "包导入结果" : "工坊安装结果";
    fact(task.kind === "package-commit" ? "新增 Mod" : "安装文件", value);
    model.notes.push("后端仅返回数量，未提供逐项身份、跳过数量或应用结果。");
  } else if (
    task.kind === "workshop-uninstall" &&
    result &&
    count(result.removed) &&
    count(result.retained)
  ) {
    model.known = true;
    model.heading = "工坊卸载结果";
    fact("已移除文件", result.removed);
    fact("保留文件", result.retained);
    if (result.retained > 0) {
      model.tone = "warning";
      model.notes.push("仍有文件保留；后端未提供逐项身份与保留原因。");
    }
  } else if (task.kind === "update-download" && text(value)) {
    model.known = true;
    model.heading = "更新包下载结果";
    fact("安装包路径", value);
    model.notes.push("安装包已下载；本结果不代表已安装或已切换到新版本。");
  } else if (
    task.kind === "preview" &&
    result &&
    count(result.cachedFiles) &&
    count(result.missingFiles)
  ) {
    model.known = true;
    model.heading = "预览缓存结果";
    fact("已缓存文件", result.cachedFiles);
    fact("预期文件", result.expectedFiles);
    fact("缺失文件", result.missingFiles);
    fact("本地版本", result.localVersion);
    if (text(result.error)) model.notes.push(text(result.error));
    if (result.missingFiles > 0 || model.notes.length) model.tone = "warning";
  } else if (
    ["package-export", "quick-export", "apx-export"].includes(task.kind) &&
    result &&
    count(result.files) &&
    text(result.path)
  ) {
    model.known = true;
    model.heading = "导出结果";
    fact("导出文件", result.files);
    fact("字节数", result.bytes);
    const paths =
      strings(result.volumes) && result.volumes.length
        ? result.volumes
        : [text(result.path)];
    model.facts.push(
      ...paths.map((p, i): [string, string] => [
        paths.length > 1 ? `分卷 ${i + 1}` : "输出路径",
        p,
      ]),
    );
  } else if (
    task.kind === "preset-create" &&
    result &&
    text(result.id) &&
    text(result.name) &&
    Array.isArray(result.items)
  ) {
    model.known = true;
    model.heading = "预设已保存";
    fact("预设", result.name);
    fact("预设 ID", result.id);
    fact("槽位数", result.items.length);
  } else if (task.kind === "scan" && result && count(result.added)) {
    model.known = true;
    model.heading = "扫描结果";
    fact("新增", result.added);
    fact("激活", result.activated);
    fact("清除", result.cleared);
    for (const [field, label] of [
      ["errors", "扫描错误"],
      ["conflicts", "资源冲突"],
    ]) {
      if (!strings(result[field])) continue;
      for (const reason of result[field])
        model.items.push({
          key: String(model.items.length),
          name: label,
          category: label,
          phase: "扫描",
          reason,
          attention: true,
          identity: [],
        });
    }
    if (model.items.length) model.tone = "warning";
  } else if (
    ["apx-cache", "apx-prefetch"].includes(task.kind) &&
    result &&
    text(result.platform) &&
    count(result.cacheFiles) &&
    typeof result.cacheComplete === "boolean"
  ) {
    model.known = true;
    model.heading = "APX 缓存结果";
    model.tone = result.cacheComplete ? "success" : "warning";
    fact("平台", result.platformLabel || result.platform);
    fact("缓存版本", result.cacheVersion);
    fact("缓存文件", result.cacheFiles);
    fact("缓存完整", result.cacheComplete ? "是" : "否");
  } else if (
    ["apx-install", "apx-restore"].includes(task.kind) &&
    result &&
    text(result.platform) &&
    count(result.installedFiles)
  ) {
    model.known = true;
    model.heading = "APX 状态";
    fact("平台", result.platformLabel || result.platform);
    fact("已安装文件", result.installedFiles);
    fact("清单文件", result.totalFiles);
    fact("缓存文件", result.cacheFiles);
    fact("本地插件版本", result.localPluginVersion);
    if (typeof result.cacheComplete === "boolean")
      fact("缓存完整", result.cacheComplete ? "是" : "否");
    for (const field of ["warning", "directoryError", "error"])
      if (text(result[field])) model.notes.push(text(result[field]));
    if (Array.isArray(result.files))
      for (const [index, entry] of result.files.entries()) {
        const file = record(entry);
        if (!text(file?.validationError)) continue;
        model.items.push({
          key: String(index),
          name: text(file?.relativePath) || "APX 文件",
          category: "文件校验异常",
          phase: "校验",
          reason: text(file?.validationError),
          attention: true,
          identity: [["目标", text(file?.target)]],
        });
      }
    if (model.notes.length || model.items.length) model.tone = "warning";
  } else if (
    task.kind === "migration" &&
    result &&
    count(result.files) &&
    text(result.source)
  ) {
    model.known = true;
    model.heading = "迁移结果";
    fact("来源", result.source);
    fact("文件数", result.files);
    if (result.gameModsApplied === false)
      model.notes.push("资源已迁移；本次未向游戏应用 Mod。");
  } else if (
    ["aux-install", "ui-preview-install"].includes(task.kind) &&
    result &&
    result.installed === true &&
    text(result.version)
  ) {
    model.known = true;
    model.heading = "插件安装结果";
    fact("版本", result.version);
    fact("路径", result.path);
    fact("预览页数", result.pages);
  }
  return model;
}

/** 诊断仅在用户展开时格式化，避免轮询时反复序列化大型结果。 */
export function taskResultDiagnostic(value: unknown): string {
  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return "结果无法序列化，请通过日志核对原始返回值。";
  }
}
