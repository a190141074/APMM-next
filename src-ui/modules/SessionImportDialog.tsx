// Modified by OpenAI - 2026-12-10
// 审查草稿可保存并关闭；后台执行与窗口生命周期分离，已完成条目不会再次提交。
import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useActions, useWorkspace } from "../hooks/useApp";
import { IPC } from "../core/ipc/commands";
import {
  importSessions,
  type ResumableImportSession,
} from "../core/services/importSessions";
import type { ImportSession } from "../core/ipc/generated/ImportSession";
import { classifyImageRow } from "../core/domain/importClassification";
import { reviewRows, sessionSummary } from "../core/domain/importReview";
import { uniquePackages, type ImportTarget } from "../core/domain/packages";
import { Modal } from "../shared/Ui";
import { PackageSelection } from "./PackageSelection";
import { PackagePublicationDetails } from "./PackagePublicationDetails";
import { ImportSessionStep } from "./ImportSessionStep";
import { ImportSessionPasswordPrompt } from "./ImportSessionPasswordPrompt";
import { appService } from "../core/services/app";
type Props = {
  onClose: () => void;
  initialPaths?: string[];
  target?: ImportTarget;
  importKind?: "images" | "packages" | "all";
  resumeSessionId?: string;
  dropMode?: boolean;
};
export function SessionImportDialog({
  onClose,
  initialPaths = [],
  target,
  importKind = "all",
  resumeSessionId,
  dropMode = false,
}: Props) {
  const { api, act, busy, notice, setNotice } = useActions();
  const workspace = useWorkspace();
  const client = useQueryClient();
  const [paths, setPaths] = useState(initialPaths);
  const [autoAnalyzing, setAutoAnalyzing] = useState(
    () =>
      importKind === "images" &&
      !dropMode &&
      !resumeSessionId &&
      !target &&
      initialPaths.length > 0 &&
      initialPaths.every((path) => path.toLowerCase().endsWith(".png")),
  );
  const [password, setPassword] = useState("");
  const passwordEdited = useRef(false);
  const [passwords, setPasswords] = useState<Record<string, string>>({});
  const [packageSources, setPackageSources] = useState<string[]>([]);
  const [passwordRequired, setPasswordRequired] = useState(false);
  const [session, setSession] = useState<ImportSession>();
  const [rows, setRows] = useState<any[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [apply, setApply] = useState(false);
  const [filter, setFilter] = useState<"all" | "attention">("all");
  const [taskId, setTaskId] = useState("");
  const [processing, setProcessing] = useState(false);
  const [result, setResult] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const reviewLock = useRef(false);
  const queue = useRef("");
  const waiting = useRef(false);
  const abort = useRef(new AbortController());
  const current = useRef<ImportSession>();
  function adopt(value: ResumableImportSession) {
    current.current = value;
    setSession(value);
    setRows(
      value.items.map((item) => ({
        ...item.row,
        id: item.id,
        phase: item.phase,
        previewUrl: item.row.path || item.row.previewUrl,
        result: item.result,
      })),
    );
    setSelected(
      new Set(
        value.items.filter((item) => item.selected).map((item) => item.id),
      ),
    );
    setApply(value.apply);
    queue.current = value.queueId || "";
    setPackageSources(value.packageSources || []);
    setPasswordRequired(value.passwordRequired || false);
  }
  useEffect(() => {
    let disposed = false;
    abort.current = new AbortController();
    if (resumeSessionId)
      void act(
        async () => {
          const value = await importSessions.resume(resumeSessionId);
          if (!disposed) adopt(value);
        },
        "",
        { refresh: false },
      );
    else {
      if (!autoAnalyzing)
        void api
          .command(IPC.credential_default_password_get)
          .then((value) => {
            if (
              !disposed &&
              !passwordEdited.current &&
              typeof value === "string"
            )
              setPassword(value);
          })
          .catch(() => {});
      if (autoAnalyzing)
        // 等 StrictMode 清理试挂载后再创建会话，失败时回到可编辑的原文件清单。
        queueMicrotask(() => {
          if (disposed) return;
          void inspect().finally(() => {
            if (!disposed) setAutoAnalyzing(false);
          });
        });
    }
    return () => {
      disposed = true;
      abort.current.abort();
      if (queue.current && !waiting.current)
        void api
          .command(IPC.package_import_queue_cancel, {
            args: { queueId: queue.current },
          })
          .catch(() => {});
    };
  }, [api, resumeSessionId]);
  async function inspect() {
    await act(
      async () => {
        const packages = uniquePackages(paths);
        if (packages.length) {
          const begin = await api.command(IPC.package_import_queue_begin);
          queue.current = begin.queueId;
          try {
            for (const path of packages)
              await api.command(IPC.package_import_queue_add, {
                args: {
                  queueId: begin.queueId,
                  path,
                  password: passwords[path] || password,
                },
              });
          } catch (error) {
            await api.command(IPC.package_import_queue_cancel, {
              args: { queueId: begin.queueId },
            });
            queue.current = "";
            throw error;
          }
        }
        const value = await importSessions.create(
          queue.current || null,
          paths.filter((path) => path.toLowerCase().endsWith(".png")),
          target,
          dropMode,
        );
        setPassword("");
        setPasswords({});
        if (!abort.current.signal.aborted) adopt(value);
        void client.invalidateQueries({ queryKey: ["import-sessions"] });
      },
      "分析已保存，请审查当前建议",
      { refresh: false },
    );
  }
  async function save(accept: boolean, selection = selected) {
    const base = current.current;
    if (!base) throw Error("会话尚未读取");
    if (passwordRequired) throw Error("请先重新输入原包密码并校验来源");
    if (reviewLock.current) throw Error("审查正在处理中，请等待当前预检完成");
    reviewLock.current = true;
    setReviewing(true);
    try {
      const value = await importSessions.review(
        base,
        rows.map((row) => ({
          id: row.id,
          selected: selection.has(row.id),
          target: row.target || null,
        })),
        apply,
        accept,
      );
      // 持久决定可能已保存；刷新失败也必须保留新版本，以便使用正确版本重试。
      current.current = value;
      await workspace.refetch({ throwOnError: true });
      await client.invalidateQueries({ queryKey: ["import-sessions"] });
      if (abort.current.signal.aborted)
        throw Error("窗口已关闭，请重新打开当前会话核对结果");
      adopt(value);
      return value;
    } finally {
      reviewLock.current = false;
      setReviewing(false);
    }
  }
  async function reviewSelection(selection: Set<string>) {
    try {
      await save(false, selection);
      setNotice("本次选择已保存并重新预检，请核对当前候选与问题");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
      throw error;
    }
  }
  async function close() {
    if (processing) {
      onClose();
      return;
    }
    if (autoAnalyzing || busy || reviewLock.current) return;
    if (!session || result || passwordRequired) {
      onClose();
      return;
    }
    await act(
      async () => {
        await save(false);
        onClose();
      },
      "会话已保存，可在资源维护中继续",
      { refresh: false },
    );
  }
  async function commit() {
    await act(async () => {
      const value = await save(true);
      if (value.acceptedRevision !== value.revision)
        throw Error("分析建议已经变化，请核对当前内容后再次确认");
      const id = await importSessions.commit(value);
      setTaskId(id);
      setProcessing(true);
      waiting.current = true;
      try {
        const task = await api.waitTask(id, abort.current.signal);
        if (abort.current.signal.aborted) return;
        if (task.status === "completed" && task.result) {
          adopt(task.result as unknown as ImportSession);
          setResult(true);
        } else {
          const resumed = await importSessions.resume(value.id);
          adopt(resumed);
          setResult(true);
          setNotice(task.message);
        }
      } finally {
        waiting.current = false;
        if (!abort.current.signal.aborted) setProcessing(false);
        void client.invalidateQueries({ queryKey: ["import-sessions"] });
      }
    }, "逐项结果已保存");
  }
  async function unlock() {
    await act(
      async () => {
        const base = current.current;
        if (!base) throw Error("会话尚未读取");
        const value = await importSessions.unlock(
          base,
          Object.fromEntries(
            packageSources.map((path) => [path, passwords[path] || password]),
          ),
        );
        setPassword("");
        setPasswords({});
        if (!abort.current.signal.aborted) adopt(value);
      },
      "原包与暂存已重新校验，请重新确认当前审查版本",
      { refresh: false },
    );
  }
  const summary = session ? sessionSummary(session.items) : null;
  const visible = reviewRows(rows, "all").filter(
    (row) =>
      filter === "all" ||
      row.status === "duplicate" ||
      reviewRows([row], "attention").length > 0,
  );
  const locked = autoAnalyzing || busy || reviewing;
  const previewNote = !appService.native && (
    <p className="muted" role="note">
      浏览器预览：分析、审查和后台任务仅保存在当前页面内存，刷新后清空；不会写入文件或游戏目录。
    </p>
  );
  return (
    <Modal
      open
      wide
      closeDisabled={!processing && locked}
      title="导入审查会话"
      onClose={() => void close()}
    >
      {autoAnalyzing ? (
        <ImportSessionStep note={previewNote} actions={null}>
          <p role="status">正在分析 {paths.length} 张 PNG…</p>
        </ImportSessionStep>
      ) : !session ? (
        <ImportSessionStep
          note={previewNote}
          notice={notice}
          actions={
            <button
              className="button primary"
              disabled={locked || !paths.length || !!resumeSessionId}
              onClick={() => void inspect()}
            >
              分析并保存
            </button>
          }
        >
          <p>
            {appService.native
              ? "分析和审查选择可以保留，在设置的资源维护中继续。包的已校验图片会保留为本机会话暂存，密码仅用于本次解密。"
              : "可从当前资源库选择示例图片或示例包，保留并关闭后在设置的资源维护中继续本页会话。模拟不会解密真实包。"}
          </p>
          <button
            className="button"
            disabled={locked || !!resumeSessionId}
            onClick={() =>
              void act(
                async () => {
                  const chosen = await api.chooseFiles(importKind);
                  const additions = Array.isArray(chosen)
                    ? chosen
                    : chosen
                      ? [chosen]
                      : [];
                  setPaths((previous) => [
                    ...new Set([...previous, ...additions]),
                  ]);
                },
                "",
                { refresh: false },
              )
            }
          >
            选择文件
          </button>
          {paths.map((path) => (
            <div className="path-row" key={path}>
              <span>{path}</span>
              <button
                className="text-button"
                disabled={locked}
                onClick={() => setPaths(paths.filter((p) => p !== path))}
              >
                移除
              </button>
            </div>
          ))}
          {!!uniquePackages(paths).length && (
            <label className="field">
              包密码
              <input
                type="password"
                autoComplete="off"
                disabled={locked}
                value={password}
                onChange={(e) => {
                  passwordEdited.current = true;
                  setPassword(e.target.value);
                }}
              />
            </label>
          )}
          {uniquePackages(paths).length > 1 &&
            uniquePackages(paths).map((path) => (
              <label className="field" key={path}>
                单包密码：{path.split(/[\/]/).pop()}
                <input
                  type="password"
                  autoComplete="off"
                  disabled={locked}
                  placeholder="留空使用包密码"
                  value={passwords[path] || ""}
                  onChange={(e) =>
                    setPasswords({ ...passwords, [path]: e.target.value })
                  }
                />
              </label>
            ))}
        </ImportSessionStep>
      ) : passwordRequired ? (
        <ImportSessionPasswordPrompt
          note={previewNote}
          notice={notice}
          paths={packageSources}
          passwords={passwords}
          disabled={locked}
          onPassword={(path, value) =>
            setPasswords({ ...passwords, [path]: value })
          }
          onClose={onClose}
          onUnlock={() => void unlock()}
        />
      ) : processing ? (
        <ImportSessionStep
          note={previewNote}
          notice={notice}
          actions={
            <>
              <button
                className="button"
                onClick={() =>
                  void act(
                    () => api.cancel(taskId),
                    "正在请求取消尚未提交的条目",
                  )
                }
              >
                取消后续处理
              </button>
              <button className="button" onClick={onClose}>
                关闭窗口
              </button>
            </>
          }
        >
          <h2>正在处理逐项导入</h2>
          <progress />
          <p>任务 {taskId}。关闭窗口后任务继续，提交结果会保留。</p>
        </ImportSessionStep>
      ) : result && summary ? (
        <ImportSessionStep
          note={previewNote}
          notice={notice}
          actions={
            <>
              {session.state !== "completed" && (
                <button className="button" onClick={() => setResult(false)}>
                  继续审查未完成条目
                </button>
              )}
              <button className="button primary" onClick={onClose}>
                返回工作区
              </button>
            </>
          }
        >
          <h2>
            {session.state === "completed" ? "处理完成" : "部分内容尚未完成"}
          </h2>
          <p>
            成功 {summary.success} · 跳过 {summary.skipped} · 失败{" "}
            {summary.failed}
          </p>
          {summary.errors.map((text, index) => (
            <p className="danger" key={index}>
              {text}
            </p>
          ))}
          {summary.warnings.map((text, index) => (
            <p key={index}>{text}</p>
          ))}
        </ImportSessionStep>
      ) : (
        <ImportSessionStep
          note={previewNote}
          notice={notice}
          actions={
            <>
              <button
                className="button"
                disabled={locked}
                onClick={() => void close()}
              >
                保留并关闭
              </button>
              <button
                className="button"
                disabled={locked}
                onClick={() =>
                  void act(() => save(false), "审查选择已保存", {
                    refresh: false,
                  })
                }
              >
                保存审查
              </button>
              <button
                className="button primary"
                disabled={
                  locked ||
                  !rows.some(
                    (row) => selected.has(row.id) && row.phase !== "completed",
                  )
                }
                onClick={() => void commit()}
              >
                确认当前版本并导入
              </button>
            </>
          }
        >
          <p>
            会话 {session.id} · 分析版本 {session.revision} · 已选{" "}
            {selected.size} / {rows.length}
            。未知来源默认不选，确认归属后可选择。
          </p>
          <div className="action-row">
            <button
              className="button"
              onClick={() => setFilter(filter === "all" ? "attention" : "all")}
            >
              {filter === "all" ? "只看待处理与冲突" : "显示全部"}
            </button>
            <button
              className="button"
              disabled={locked}
              onClick={() =>
                setSelected(
                  new Set(
                    rows
                      .filter((row) =>
                        row.phase === "completed"
                          ? selected.has(row.id)
                          : row.status !== "error" &&
                            row.status !== "duplicate",
                      )
                      .map((row) => row.id),
                  ),
                )
              }
            >
              选择可导入条目
            </button>
          </div>
          <PackagePublicationDetails rows={rows} selected={selected} />
          <PackageSelection
            rows={visible}
            contextRows={rows}
            disabled={locked}
            selected={selected}
            onReview={reviewSelection}
            onLocate={() => setFilter("all")}
            onSelect={(next) =>
              setSelected(
                new Set([
                  ...next,
                  ...rows
                    .filter(
                      (row) =>
                        row.phase === "completed" && selected.has(row.id),
                    )
                    .map((row) => row.id),
                ]),
              )
            }
            resources={workspace.data?.resources || []}
            queue={queue.current}
            onTarget={(id, targetRow) =>
              setRows((old) =>
                old.map((row) =>
                  row.id === id && row.phase !== "completed"
                    ? classifyImageRow(
                        row,
                        targetRow,
                        workspace.data?.catalog?.revision,
                      )
                    : row,
                ),
              )
            }
          />
          <label className="check-field">
            <input
              type="checkbox"
              disabled={locked}
              checked={apply}
              onChange={(e) => setApply(e.target.checked)}
            />
            应用包内所选 Mod（图片按导入入口规则处理）
          </label>
        </ImportSessionStep>
      )}
    </Modal>
  );
}
