// Modified by OpenAI — 2026-12-09
// 手动扫描与审查共用任务中心；关闭窗口只终止当前等待，扫描结果可重新打开。
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CopyCheck } from "lucide-react";
import { useTasks } from "../../hooks/useApp";
import { appService } from "../../core/services/app";
import { syncTaskCompletion } from "../../core/services/taskCompletion";
import { Modal } from "../../shared/Ui";
import { ThemedSelect } from "../../shared/ThemedSelect";
import { SimilarityReview } from "./SimilarityReview";
import {
  cleanTaskMessage,
  PAGE_SIZE,
  prepareRemoval,
  recentSimilarityScan,
  removeReviewed,
  scanIdFrom,
  similarityPage,
  type RemovalReview,
} from "./review";
import type { TaskSnapshot } from "../../core/ipc/generated/TaskSnapshot";
import "./similarity.css";
const errorText = (error: unknown) =>
  error instanceof Error ? error.message : String(error);
export function CandidateSimilarityButton({
  category,
  label,
}: {
  category: string;
  label: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="button subtle" onClick={() => setOpen(true)}>
        <CopyCheck size={16} />
        相似查重
      </button>
      {open && (
        <CandidateSimilarityDialog
          category={category}
          label={label}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
export function CandidateSimilarityDialog({
  category,
  label,
  onClose,
}: {
  category: string;
  label: string;
  onClose: () => void;
}) {
  const client = useQueryClient();
  const { data: tasks = [] } = useTasks();
  const [scope, setScope] = useState("current");
  const [scanId, setScanId] = useState<string | null>(null);
  const [taskId, setTaskId] = useState<string | null>(null);
  const [threshold, setThreshold] = useState(95);
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [compare, setCompare] = useState<string[]>([]);
  const [notice, setNotice] = useState("");
  const [working, setWorking] = useState(false);
  const [cancelPending, setCancelPending] = useState(false);
  const [review, setReview] = useState<RemovalReview | null>(null);
  const lifetime = useRef(new AbortController());
  const waiting = useRef<AbortController | null>(null);
  const recovered = useRef(false);
  const active = tasks.find((task) => task.id === taskId);
  const scanning =
    !!taskId && (!active || ["queued", "running"].includes(active.status));
  const pageKey = ["candidate-similarity-results", scanId, threshold, offset];
  const results = useQuery({
    queryKey: pageKey,
    enabled: !!scanId && appService.native,
    queryFn: () => similarityPage(appService, scanId!, threshold, offset),
    retry: false,
  });
  const stopWaiting = () => {
    waiting.current?.abort();
    waiting.current = null;
  };
  const waitForScan = async (id: string) => {
    const owner = lifetime.current;
    stopWaiting();
    const controller = new AbortController();
    waiting.current = controller;
    try {
      const done = await appService.waitTask(id, controller.signal);
      if (controller.signal.aborted || owner.signal.aborted) return;
      const resultId = scanIdFrom(done);
      if (resultId) {
        setScanId(resultId);
        setOffset(0);
        setSelected(new Set());
      }
      setTaskId(null);
      setCancelPending(false);
      if (done.status !== "completed")
        setNotice(done.message || "扫描未完成，已生成的结果可以审查。");
      else if (!resultId) setNotice("扫描未返回结果编号，请查看任务中心。");
    } catch (error) {
      if (!controller.signal.aborted && !owner.signal.aborted) {
        setTaskId(null);
        setCancelPending(false);
        setNotice(errorText(error));
      }
    } finally {
      if (waiting.current === controller) waiting.current = null;
    }
  };
  useEffect(() => {
    // StrictMode 会先清理再重新订阅，每轮订阅必须持有独立的有效期。
    const owner = new AbortController();
    lifetime.current = owner;
    recovered.current = false;
    return () => {
      owner.abort();
      stopWaiting();
    };
  }, []);
  useEffect(() => {
    if (recovered.current || !tasks.length || !appService.native) return;
    recovered.current = true;
    const previous = recentSimilarityScan(tasks);
    if (!previous) return;
    if (["queued", "running"].includes(previous.status)) {
      setTaskId(previous.id);
      void waitForScan(previous.id);
    } else {
      const resultId = scanIdFrom(previous);
      if (resultId) setScanId(resultId);
    }
  }, [tasks]);
  const startScan = async () => {
    const owner = lifetime.current;
    setWorking(true);
    setNotice("");
    setReview(null);
    setScanId(null);
    setOffset(0);
    setCancelPending(false);
    setSelected(new Set());
    setCompare([]);
    recovered.current = true;
    try {
      const id = await appService.task(
        "candidate-similarity-scan",
        "扫描相似候选",
        { category: scope === "all" ? null : category },
      );
      if (owner.signal.aborted) return;
      setTaskId(id);
      void waitForScan(id);
      await client.invalidateQueries({ queryKey: ["tasks"] });
    } catch (error) {
      if (!owner.signal.aborted) setNotice(errorText(error));
    } finally {
      if (!owner.signal.aborted) setWorking(false);
    }
  };
  const confirmSelection = async () => {
    if (!scanId) return;
    const owner = lifetime.current;
    setWorking(true);
    setNotice("");
    try {
      const next = await prepareRemoval(
        appService,
        scanId,
        threshold,
        offset,
        selected,
      );
      if (!owner.signal.aborted) setReview(next);
    } catch (error) {
      if (!owner.signal.aborted) {
        setNotice(errorText(error));
        setSelected(new Set());
        void results.refetch();
      }
    } finally {
      if (!owner.signal.aborted) setWorking(false);
    }
  };
  const clean = async () => {
    if (!review) return;
    const owner = lifetime.current;
    setWorking(true);
    setNotice("");
    stopWaiting();
    const controller = new AbortController();
    waiting.current = controller;
    try {
      const done: TaskSnapshot = await removeReviewed(
        appService,
        review,
        controller.signal,
      );
      await syncTaskCompletion(client, done);
      if (controller.signal.aborted || owner.signal.aborted) return;
      setNotice(cleanTaskMessage(done));
      setSelected(new Set());
      setReview(null);
      void results.refetch();
    } catch (error) {
      if (!controller.signal.aborted && !owner.signal.aborted) {
        setNotice(errorText(error));
        setReview(null);
        setSelected(new Set());
        void results.refetch();
      }
    } finally {
      if (waiting.current === controller) waiting.current = null;
      if (!owner.signal.aborted) setWorking(false);
    }
  };
  const cancelScan = async () => {
    if (!taskId || cancelPending) return;
    const owner = lifetime.current;
    setCancelPending(true);
    try {
      await appService.cancel(taskId);
      if (!owner.signal.aborted)
        setNotice("已请求取消，正在等待安全检查点和最终扫描结果。");
    } catch (error) {
      if (!owner.signal.aborted) {
        setCancelPending(false);
        setNotice(errorText(error));
      }
    }
  };
  const changePage = (next: number) => {
    setOffset(next);
    setSelected(new Set());
    setCompare([]);
  };
  return (
    <Modal
      open
      wide
      title="相似候选查重"
      className="similarity-modal"
      onClose={onClose}
    >
      <div className="wizard-body similarity-body">
        <p>
          按同一实际资源槽位分组比较。相似度是筛选分数，请先对比图片，再确认是否把所选候选移入回收站。
        </p>
        {!appService.native && (
          <p role="status" className="inline-notice">
            相似识别在桌面应用中运行；浏览器预览不生成识别结果。
          </p>
        )}
        <div className="similarity-toolbar">
          <ThemedSelect
            label="查重范围"
            value={scope}
            onValueChange={setScope}
            disabled={scanning || working}
            options={[
              { value: "current", label: "当前分类 · " + label },
              { value: "all", label: "全部分类" },
            ]}
          />
          <button
            className="button primary"
            disabled={!appService.native || scanning || working}
            onClick={() => void startScan()}
          >
            手动扫描
          </button>
          <label className="similarity-threshold">
            相似度阈值 {threshold}%
            <input
              type="range"
              aria-label="相似度阈值"
              min={85}
              max={100}
              step={1}
              value={threshold}
              disabled={working || !!review}
              onChange={(event) => {
                setThreshold(Number(event.target.value));
                changePage(0);
              }}
            />
          </label>
        </div>
        {(scanning || (working && !review)) && (
          <div className="similarity-task" role="status">
            <span>
              {scanning
                ? active?.message || "扫描任务已排队…"
                : "正在核对最新保护状态…"}{" "}
              {active?.total ? active.done + "/" + active.total : ""}
            </span>
            {scanning && (
              <button
                className="button"
                disabled={cancelPending || active?.canCancel === false}
                onClick={() => void cancelScan()}
              >
                {cancelPending ? "正在取消扫描…" : "取消扫描"}
              </button>
            )}
          </div>
        )}
        {notice && (
          <p role="status" className="inline-notice">
            {notice}
          </p>
        )}
        {results.isError && (
          <p role="alert" className="danger">
            {errorText(results.error)}
          </p>
        )}
        {scanId && results.isFetching && <p role="status">正在读取查重结果…</p>}
        {results.data && (
          <>
            <p className="similarity-summary">
              已检查 {results.data.scanned} 项 · 复用 {results.data.cached} 项 ·
              当前阈值 {results.data.totalGroups} 组
            </p>
            {results.data.skipped.length > 0 && (
              <details>
                <summary>跳过 {results.data.skipped.length} 项</summary>
                {results.data.skipped.map((item, index) => (
                  <p key={index}>{item}</p>
                ))}
              </details>
            )}
            <SimilarityReview
              page={results.data}
              selected={selected}
              disabled={working || !!review || results.isFetching}
              compareIds={compare}
              onCompare={setCompare}
              onToggle={(id) =>
                setSelected((current) => {
                  const next = new Set(current);
                  next.has(id) ? next.delete(id) : next.add(id);
                  return next;
                })
              }
            />
            <div className="similarity-footer">
              <button
                className="button"
                disabled={offset === 0 || working || results.isFetching}
                onClick={() => changePage(Math.max(0, offset - PAGE_SIZE))}
              >
                上一页
              </button>
              <span>
                第 {Math.floor(offset / PAGE_SIZE) + 1} 页 · 已选{" "}
                {selected.size} 项
              </span>
              <button
                className="button"
                disabled={
                  offset + PAGE_SIZE >= results.data.totalGroups ||
                  working ||
                  results.isFetching
                }
                onClick={() => changePage(offset + PAGE_SIZE)}
              >
                下一页
              </button>
              <button
                className="button"
                disabled={!selected.size || working}
                onClick={() => setSelected(new Set())}
              >
                清空选择
              </button>
              <button
                className="button primary"
                disabled={!selected.size || working || results.isFetching}
                onClick={() => void confirmSelection()}
              >
                审查移入回收站
              </button>
            </div>
          </>
        )}
        {!scanId && !scanning && appService.native && (
          <p>点击手动扫描开始比较；关闭后可从此入口恢复最近的扫描结果。</p>
        )}
      </div>
      {review && (
        <Modal
          open
          role="alertdialog"
          title="确认移入回收站"
          onClose={() => !working && setReview(null)}
          closeDisabled={working}
        >
          <div className="wizard-body">
            <p>
              将以下 {review.candidates.length} 项候选移入回收站。相似度阈值：
              {review.threshold}%。可在设置的候选回收记录恢复。
            </p>
            <ul>
              {review.candidates.map((item) => (
                <li key={item.id}>
                  {item.sourceName} · {item.width} × {item.height}
                </li>
              ))}
            </ul>
            <p>
              提交时将再次核对文件和保护状态；已应用、预设引用及每组最后一份候选会保留。
            </p>
            <div className="action-row">
              <button
                className="button"
                disabled={working}
                onClick={() => setReview(null)}
              >
                取消
              </button>
              <button
                className="button primary"
                disabled={working}
                onClick={() => void clean()}
              >
                {working ? "正在移入回收站…" : "确认移入回收站"}
              </button>
            </div>
          </div>
        </Modal>
      )}
    </Modal>
  );
}
