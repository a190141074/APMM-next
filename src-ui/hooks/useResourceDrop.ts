// Modified by OpenAI - 2026-12-10
// 悬停只命中鼠标下的元素，松开后才为没有明确部位的 PNG 匹配归属。修改于 2026-12-01。
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { appService } from "../core/services/app";
import { syncTaskCompletion, useDrop } from "./useApp";
import {
  dropSummary,
  dropMatchingMessage,
  planDrop,
  rowTarget,
  type DropEvent,
} from "../core/domain/dropImport";
import type { ResourceRecord } from "../core/ipc/generated/ResourceRecord";
import type { CatalogView } from "../core/ipc/generated/CatalogView";

type Options = {
  resources: ResourceRecord[];
  catalog?: CatalogView;
  route: string;
  blocked: boolean;
  onUnknown: (paths: string[], packages: string[]) => void;
  onPackages: (paths: string[]) => void;
  onPluginArchives: (paths: string[]) => void;
  notice: (message: string) => void;
};

export function useResourceDrop(options: Options) {
  const client = useQueryClient();
  const byKey = useMemo(
    () => new Map(options.resources.map((row) => [row.key, row])),
    [options.resources],
  );
  const current = useRef({ ...options, byKey });
  current.current = { ...options, byKey };
  const [feedback, setFeedback] = useState<{ message: string } | null>(null);
  const [importing, setImporting] = useState(false);
  const hover = useRef({
    active: false,
    hasImages: false,
    hasPackages: false,
    hasOther: false,
    position: undefined as DropEvent["position"],
    frame: 0,
    message: "",
    element: null as HTMLElement | null,
  });
  const generation = useRef(0);
  const abort = useRef(new AbortController());

  const clear = useCallback(() => {
    const state = hover.current;
    cancelAnimationFrame(state.frame);
    state.frame = 0;
    state.active = false;
    state.element?.classList.remove("resource-drop-target");
    state.element = null;
    if (state.message) setFeedback(null);
    state.message = "";
  }, []);

  const hit = useCallback((position: DropEvent["position"]) => {
    const element =
      position && document.elementFromPoint(position.x, position.y);
    const slot =
      element?.closest<HTMLElement>("[data-drop-resource-key]") ?? null;
    const row =
      slot?.dataset.dropResourceKey &&
      current.current.byKey.get(slot.dataset.dropResourceKey);
    return {
      slot,
      row: row || undefined,
      market:
        current.current.route === "auxiliary" &&
        !!element?.closest('[data-plugin-drop-zone="true"]'),
    };
  }, []);

  const blocked = useCallback(
    () =>
      current.current.blocked ||
      !!document.querySelector('[role="dialog"], dialog[open]'),
    [],
  );
  const show = useCallback(() => {
    const state = hover.current;
    state.frame = 0;
    if (!state.active) return;
    const { row, slot, market } = hit(state.position);
    let message: string;
    let element: HTMLElement | null = null;
    if (blocked() || appService.fileIntakeBusy)
      message = "请先完成当前对话框或导入";
    else if (market) message = "松开放入插件 ZIP，识别通过后将进入安装任务队列";
    else {
      const parts: string[] = [];
      if (state.hasImages) {
        if (row) {
          element = slot;
          parts.push(
            `松开导入到 ${row.entityName} · ${row.resourceLabel || row.sectionLabel} (${row.canonical})`,
          );
        } else parts.push("松开后按名称识别 PNG");
      }
      if (state.hasPackages) parts.push("松开导入 APMod");
      if (state.hasOther) parts.push("仅支持 PNG／APMod");
      message = parts.join("；") || "松开导入 PNG／APMod";
      if (!appService.native) message += "（浏览器预览，请在桌面版导入）";
    }
    if (state.element !== element) {
      state.element?.classList.remove("resource-drop-target");
      element?.classList.add("resource-drop-target");
      state.element = element;
    }
    if (state.message !== message) {
      state.message = message;
      setFeedback({ message });
    }
  }, [blocked, hit]);

  const handler = useCallback(
    (event: DropEvent) => {
      const state = hover.current;
      if (event.type === "leave") {
        clear();
        return;
      }
      if (event.type === "enter") {
        state.active = true;
        const paths = event.paths || [];
        state.hasImages =
          !paths.length || paths.some((path) => /\.png$/i.test(path));
        state.hasPackages = paths.some((path) => /\.apmod$/i.test(path));
        state.hasOther = paths.some((path) => !/\.(png|apmod)$/i.test(path));
      }
      if (event.type === "enter" || event.type === "over") {
        state.position = event.position;
        if (state.active && !state.frame)
          state.frame = requestAnimationFrame(show);
        return;
      }
      const { row, market } = hit(event.position);
      const paths = event.paths || [];
      clear();
      if (blocked() || appService.fileIntakeBusy) {
        current.current.notice("请先完成当前对话框或导入");
        return;
      }
      if (market) {
        const archives = paths.filter((path) => /\.zip$/i.test(path));
        if (archives.length) current.current.onPluginArchives(archives);
        else current.current.notice("插件市场只接收 .zip 插件包");
        return;
      }
      if (!appService.native) {
        current.current.notice(
          "请在桌面版拖入本地 PNG／APMod；浏览器预览只展示拖入反馈。",
        );
        return;
      }
      // 整批识别和明确落点固定同一快照；等待期间目录改变就要求重新识别。
      const selection = current.current;
      const catalogRevision = selection.catalog?.revision;
      const target = row && rowTarget(row, catalogRevision);
      const release = appService.beginFileIntake();
      if (!release) return;
      setImporting(true);
      const version = generation.current;
      const { signal } = abort.current;
      const stale = () => signal.aborted || version !== generation.current;
      void (async () => {
        try {
          const images = target
            ? []
            : paths.filter((path) => /\.png$/i.test(path));
          const matches = images.length
            ? await appService.matchDrop(images, catalogRevision)
            : [];
          if (stale()) return;
          if (catalogRevision !== current.current.catalog?.revision) {
            current.current.notice("资源索引已更新，请重新拖入以识别归属");
            return;
          }
          if (blocked()) {
            current.current.notice("请先完成当前对话框或导入");
            return;
          }
          const plan = planDrop(
            paths,
            matches,
            target,
            selection.resources,
            selection.catalog?.matchingRules,
            catalogRevision,
          );
          const messages = plan.diagnostics
            .filter((d) => d.status !== "matched")
            .map(dropMatchingMessage);
          if (plan.unsupported.length)
            messages.push(
              `不支持：${plan.unsupported.map((p) => p.split(/[\\/]/).pop()).join("、")}；仅支持 PNG／APMod`,
            );
          if (plan.known.length) {
            current.current.notice(
              target
                ? `正在将 ${plan.known.length} 张 PNG 加入 ${target.canonical}…`
                : `正在导入 ${plan.known.length} 张 PNG…`,
            );
            // 名称规则命中的文件继续由后端自动归类，只有落点和智能消歧结果需要提交目标。
            const targets = target
              ? plan.targets
              : Object.fromEntries(
                  plan.diagnostics
                    .filter((d) => d.status === "matched")
                    .map((d) => [d.path, plan.targets[d.path]]),
                );
            try {
              const results = await appService.importDrop(
                plan.known,
                targets,
                signal,
                undefined,
                {
                  catalogRevision,
                  onComplete: (task) => {
                    void syncTaskCompletion(client, task).catch((error) => {
                      if (!stale())
                        current.current.notice(
                          "导入任务已结束，刷新列表失败：" + String(error),
                        );
                    });
                  },
                },
              );
              messages.push(dropSummary(results));
              for (const r of results)
                if (r.reason || r.applyError)
                  messages.push(
                    `${r.file}：${r.applyError ? "已入库、未应用：" + r.applyError : r.reason}`,
                  );
            } catch (error) {
              messages.push(`PNG 导入未完成：${String(error)}`);
            }
          }
          if (stale()) return;
          if ((plan.unknown.length || plan.packages.length) && blocked())
            messages.push("请先完成当前对话框，再重新拖入尚未处理的文件");
          else if (plan.unknown.length)
            current.current.onUnknown(plan.unknown, plan.packages);
          else if (plan.packages.length)
            current.current.onPackages(plan.packages);
          if (messages.length) current.current.notice(messages.join("；"));
        } catch (error) {
          if (!stale()) current.current.notice(String(error));
        } finally {
          release();
          if (!signal.aborted) setImporting(false);
        }
      })();
    },
    [blocked, clear, client, hit, show],
  );

  useDrop(handler);
  useEffect(() => {
    generation.current++;
    clear();
  }, [options.route, options.blocked, clear]);
  useEffect(() => {
    abort.current = new AbortController();
    return () => {
      abort.current.abort();
      clear();
    };
  }, [clear]);
  return { feedback, importing };
}
