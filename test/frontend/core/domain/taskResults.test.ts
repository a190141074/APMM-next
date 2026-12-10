// Modified by OpenAI - 2026-12-10。缓存结果不得继承安装诊断。
import { describe, expect, it } from "vitest";
import type { TaskSnapshot } from "../../../../src-ui/core/ipc/generated/TaskSnapshot";
import {
  describeTaskResult,
  taskPhaseLabel,
  taskResultDiagnostic,
  taskStatusFeedback,
} from "../../../../src-ui/core/domain/taskResults";
const task = (
  kind: string,
  result: unknown,
  status = "completed",
): TaskSnapshot => ({
  id: "task-1",
  title: "导入",
  kind,
  status,
  phase: "commit",
  message: "已完成",
  done: 2,
  total: 4,
  speed: null,
  revision: 7,
  canCancel: false,
  canRetry: false,
  result,
});

describe("任务结果契约", () => {
  it.each(["apx-cache", "apx-prefetch"])("%s 只展示缓存结果，兼容带安装诊断的旧历史", (kind) => {
    const snapshot = task(kind, {
      platform: "CN_BILIBILI",
      platformLabel: "Bilibili",
      cacheVersion: "1.2.3",
      cacheComplete: true,
      cacheFiles: 11,
      cacheBytes: 4096,
      installedFiles: 0,
      totalFiles: 7,
      warning: "LocalLow 缓存目录不存在，请手动设置",
      directoryError: "LocalLow 缓存目录不存在，请手动设置",
      files: [{ relativePath: "patch.dll", validationError: "本地文件校验不一致", target: "fixture/game/patch.dll" }],
    });
    const result = describeTaskResult(snapshot);
    expect(result.heading).toBe("APX 缓存结果");
    expect(result.tone).toBe("success");
    expect(result.facts).toContainEqual(["缓存文件", "11"]);
    expect(result.facts).not.toContainEqual(["已安装文件", "0"]);
    expect(result.notes).toEqual([]);
    expect(result.items).toEqual([]);
    expect(taskStatusFeedback(snapshot, result).label).toBe("已完成");
  });
  it("后台缓存的新结果不依赖安装字段，真实缓存失败仍显示失败", () => {
    const snapshot = task("apx-prefetch", { platform: "CN_TAPTAP", cacheVersion: "1.2.3", cacheComplete: true, cacheFiles: 2, cacheBytes: 8 });
    expect(describeTaskResult(snapshot)).toMatchObject({ known: true, tone: "success", notes: [], items: [] });
    const failed = task("apx-prefetch", null, "failed");
    expect(taskStatusFeedback(failed, describeTaskResult(failed))).toEqual({ label: "失败", tone: "danger" });
  });
  it("主动安装仍展示所选渠道的目录错误", () => {
    const snapshot = task("apx-install", { platform: "CN_BILIBILI", installedFiles: 0, directoryError: "所选游戏目录不存在" });
    const result = describeTaskResult(snapshot);
    expect(result.notes).toContain("所选游戏目录不存在");
    expect(taskStatusFeedback(snapshot, result).tone).toBe("warning");
  });
  it("查重扫描的跳过计数与收尾警告不混入失败", () => {
    const scan = describeTaskResult(task("candidate-similarity-scan", { scanId: "scan", scanned: 6, cached: 4, skipped: 2 }));
    expect(scan.facts).toContainEqual(["未能检查", "2"]);
    expect(scan.tone).toBe("warning");
    const clean = describeTaskResult(task("candidate-similarity-clean", { removedIds: ["a"], errors: [], warnings: [{ id: "a", reason: "已提交，收尾待恢复" }], notProcessed: [], status: "partial" }));
    expect(clean.facts).toContainEqual(["失败", "0"]);
    expect(clean.facts).toContainEqual(["收尾警告", "1"]);
    expect(clean.tone).toBe("warning");
    expect(clean.items[0].category).toBe("收尾待核对");
    expect(clean.items[0].reason).toBe("已提交，收尾待恢复");
  });
  it("相似查重扫描和部分回收结果具有准确计数", () => {
    const scan = describeTaskResult(task("candidate-similarity-scan", {scanId:"scan",scanned:6,cached:4,skipped:["坏图"]}));
    expect(scan.known).toBe(true);
    expect(scan.facts).toContainEqual(["检查候选", "6"]);
    const clean = describeTaskResult(task("candidate-similarity-clean", {removedIds:["a"],errors:[{id:"b",reason:"被预设引用"}],notProcessed:["c"],status:"partial"}));
    expect(clean.known).toBe(true);
    expect(clean.facts).toContainEqual(["已移入回收站", "1"]);
    expect(clean.facts).toContainEqual(["未处理", "1"]);
    expect(clean.tone).toBe("warning");
    expect(clean.items[0].reason).toBe("被预设引用");
  });
  it("终态 completed 仍统计部分失败，保留同名文件的独立身份", () => {
    const snapshot = task("images-import", [
      { file: "同名.png", ok: true, canonical: "slot-a", hash: "a" },
      {
        file: "同名.png",
        ok: false,
        canonical: "slot-b",
        reason: "内容已改变",
      },
    ]);
    const result = describeTaskResult(snapshot);
    expect(result.facts).toContainEqual(["导入失败", "1"]);
    expect(result.items[0].identity).toContainEqual(["资源标识", "slot-a"]);
    expect(result.items[1].identity).toContainEqual(["资源标识", "slot-b"]);
    expect(result.items[1].reason).toBe("内容已改变");
    expect(new Set(result.items.map((i) => i.key)).size).toBe(2);
    expect(taskStatusFeedback(snapshot, result)).toEqual({
      label: "处理结束 · 有失败",
      tone: "danger",
    });
  });
  it("入库成功、应用失败保留入库事实，不计作导入失败", () => {
    const snapshot = task("images-import", [
      { ok: true, file: "a.png", applyError: "游戏占用", applied: false },
    ]);
    const result = describeTaskResult(snapshot);
    expect(result.items[0]).toMatchObject({
      category: "应用未完成",
      reason: "已入库，应用未完成：游戏占用",
    });
    expect(result.facts).toContainEqual(["新增入库", "1"]);
    expect(result.facts).not.toContainEqual(["导入失败", "1"]);
    expect(taskStatusFeedback(snapshot, result).tone).toBe("warning");
  });
  it("会话保留逐项阶段、ID、路径、重复与未选择语义", () => {
    const result = describeTaskResult(
      task("import-session", {
        id: "session-a",
        state: "interrupted",
        revision: 9,
        items: [
          {
            id: "a",
            selected: true,
            phase: "completed",
            row: { path: "F:/a.png", meta: { entityId: "101" } },
            result: { ok: true, duplicate: true, file: "a.png" },
          },
          { id: "b", selected: false, phase: "review", row: {}, result: null },
          {
            id: "c",
            selected: true,
            phase: "interrupted",
            row: {},
            result: null,
          },
        ],
      }),
    );
    expect(result.facts).toContainEqual(["会话修订号", "9"]);
    expect(result.facts).toContainEqual(["重复跳过", "1"]);
    expect(result.facts).toContainEqual(["未选择", "1"]);
    expect(result.items[0].identity).toContainEqual(["条目 ID", "a"]);
    expect(result.items[0].identity).toContainEqual(["来源路径", "F:/a.png"]);
    expect(result.items[2]).toMatchObject({
      category: "未确认完成",
      phase: "中断",
    });
  });
  it("取消时不推算未返回条目的成功或失败，保留已完成项", () => {
    const snapshot = task(
      "import-session",
      {
        state: "interrupted",
        items: [
          { id: "a", selected: true, phase: "completed", result: { ok: true } },
          { id: "b", selected: true, phase: "review", result: null },
        ],
      },
      "cancelled",
    );
    const result = describeTaskResult(snapshot);
    expect(result.facts).toContainEqual(["新增入库", "1"]);
    expect(result.items[1].category).toBe("未确认完成");
    expect(result.items[1].reason).toContain("任务已取消");
    expect(taskStatusFeedback(snapshot, result).label).toBe("已取消");
  });
  it("零新增是有效结果，不从 done/total 推算跳过数", () => {
    const result = describeTaskResult(task("package-commit", 0));
    expect(result.known).toBe(true);
    expect(result.facts).toEqual([["新增 Mod", "0"]]);
    expect(result.notes.join()).toContain("未提供逐项身份");
  });
  it("导出使用分卷路径和文件数，忽略任务进度计数", () => {
    const result = describeTaskResult(
      task("package-export", {
        files: 6,
        bytes: 1024,
        path: "F:/a",
        volumes: ["F:/a.001", "F:/a.002"],
      }),
    );
    expect(result.facts).toContainEqual(["导出文件", "6"]);
    expect(result.facts).toContainEqual(["分卷 2", "F:/a.002"]);
  });
  it("未知结构、false 和错误返回类型均不伪装为已识别成功", () => {
    for (const value of [false, { ok: true }, 0, ["new-field"]]) {
      const snapshot = task("future-task", value);
      const result = describeTaskResult(snapshot);
      expect(result.known).toBe(false);
      expect(taskStatusFeedback(snapshot, result).tone).toBe("neutral");
      expect(taskResultDiagnostic(value)).toContain(
        JSON.stringify(value)
          .replace(/[{}\[\]]/g, "")
          .split(":")[0],
      );
    }
    expect(describeTaskResult(task("package-commit", -1)).known).toBe(false);
    expect(
      describeTaskResult(task("images-import", [{ ok: "true" }])).items[0]
        .category,
    ).toBe("未确认完成");
  });
  it("扫描错误与 APX 校验异常可读且不丢诊断", () => {
    expect(
      describeTaskResult(
        task("scan", { added: 0, errors: ["文件占用"], conflicts: ["多候选"] }),
      ).items.map((i) => i.category),
    ).toEqual(["扫描错误", "资源冲突"]);
    const result = describeTaskResult(
      task("apx-install", {
        platform: "CN",
        installedFiles: 0,
        totalFiles: 2,
        cacheComplete: true,
        files: [
          {
            relativePath: "a.bin",
            validationError: "哈希错误",
            target: "F:/game/a.bin",
          },
        ],
      }),
    );
    expect(result.items[0]).toMatchObject({
      name: "a.bin",
      category: "文件校验异常",
      reason: "哈希错误",
    });
    expect(result.tone).toBe("warning");
  });
  it("已存在的其他返回值使用各自语义", () => {
    expect(
      describeTaskResult(
        task("preset-create", { id: "p", name: "预设", items: [{}, {}] }),
      ).facts,
    ).toContainEqual(["槽位数", "2"]);
    expect(
      describeTaskResult(
        task("migration", {
          source: "F:/old",
          files: 0,
          gameModsApplied: false,
        }),
      ).notes[0],
    ).toContain("未向游戏应用");
    expect(
      describeTaskResult(
        task("ui-preview-install", {
          version: "1",
          installed: true,
          pages: 10,
        }),
      ).facts,
    ).toContainEqual(["预览页数", "10"]);
  });
  it("后端缺少原因时明确说明，未知阶段原样保留", () => {
    expect(
      describeTaskResult(task("images-import", [{ ok: false }])).items[0]
        .reason,
    ).toBe("后端未提供失败原因。");
    expect(taskPhaseLabel("future-stage")).toBe("future-stage");
    expect(taskPhaseLabel("toString")).toBe("toString");
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(taskResultDiagnostic(circular)).toContain("无法序列化");
  });
  it("工坊卸载仍有保留文件时，不显示为全部成功", () => {
    const snapshot = task("workshop-uninstall", { removed: 3, retained: 2 });
    const result = describeTaskResult(snapshot);
    expect(result.facts).toContainEqual(["保留文件", "2"]);
    expect(result.notes[0]).toContain("未提供逐项身份与保留原因");
    expect(taskStatusFeedback(snapshot, result).tone).toBe("warning");
  });
  it("下载结果区分缺失预览与更新包尚未安装", () => {
    const preview = describeTaskResult(
      task("preview", { cachedFiles: 2, missingFiles: 1, expectedFiles: 3 }),
    );
    expect(preview.tone).toBe("warning");
    expect(preview.facts).toContainEqual(["缺失文件", "1"]);
    const update = describeTaskResult(
      task("update-download", "F:/updates/app.exe"),
    );
    expect(update.facts).toContainEqual(["安装包路径", "F:/updates/app.exe"]);
    expect(update.notes[0]).toContain("不代表已安装");
  });
});
