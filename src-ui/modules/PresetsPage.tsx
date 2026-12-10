// Modified by OpenAI - 2026-12-10。
import { CreatePresetDialog } from "./CreatePresetDialog";
import { PresetSlotAdder } from "./PresetSlotAdder";
// 预设页管理固定范围、锁定和问题修复；任何应用必须先查看实际变更清单。
import { useEffect, useMemo, useState } from "react";
import type { WorkspaceSnapshot } from "../core/ipc/generated/WorkspaceSnapshot";
import type { PresetItem } from "../core/ipc/generated/PresetItem";
import type { ResourceRecord } from "../core/ipc/generated/ResourceRecord";
import { useActions, useTasks } from "../hooks/useApp";
import { usePresetDetail, usePresetService } from "../hooks/useManagement";
import { AssetImage } from "../shared/Ui";
import { PresetConfirmationDialog } from "./PresetConfirmationDialog";
import { ThemedSelect } from "../shared/ThemedSelect";
import { slotOfResource } from "../core/domain/resources";
import { appService } from "../core/services/app";
import {
  createdPresetId,
  pendingPresetTasks,
} from "../core/services/management";

export function PresetsPage({ snapshot }: { snapshot: WorkspaceSnapshot }) {
  const { act, busy, notice, setNotice } = useActions();
  const tasks = useTasks();
  const [pendingCreate, setPendingCreate] = useState<string[]>([]);
  const service = usePresetService();
  const [id, setId] = useState("");
  const catalogRevision = snapshot.catalog?.revision;
  const detail = usePresetDetail(id, catalogRevision);
  const [create, setCreate] = useState(false);
  const [draft, setDraft] = useState<PresetItem[] | null>(null);
  const [editingName, setEditingName] = useState("");
  const [confirm, setConfirm] = useState<"apply" | "delete" | null>(null);
  const [confirmedPreview, setConfirmedPreview] =
    useState<typeof detail.data>();
  const [confirmedRevision, setConfirmedRevision] = useState<string>();
  const staleConfirmation =
    confirm === "apply" &&
    (!confirmedPreview ||
      confirmedRevision !== catalogRevision ||
      confirmedPreview !== detail.data);
  const [all, setAll] = useState(false);
  const [limit, setLimit] = useState(30);
  const rows = useMemo(
    () => snapshot.resources.filter((r) => r.category !== "temporary"),
    [snapshot.resources],
  );
  const preset = detail.data?.preset;
  const byCanonical = useMemo(
    () => new Map(rows.map((row) => [row.canonical, row])),
    [rows],
  );
  const draftByCanonical = useMemo(
    () => new Map(draft?.map((item) => [item.canonical, item])),
    [draft],
  );
  const savedSlots = useMemo(
    () => new Set(detail.data?.changes.map(({ item }) => item.canonical)),
    [detail.data?.changes],
  );
  useEffect(() => {
    const updates = pendingPresetTasks(pendingCreate, tasks.data || []);
    if (!updates.finished.length) return;
    const savedIds = updates.finished
      .map(createdPresetId)
      .filter((id): id is string => !!id);
    if (savedIds.length) setId(savedIds[savedIds.length - 1]);
    setNotice(
      updates.finished
        .map(
          (task) =>
            `${task.title}：${createdPresetId(task) ? "预设已保存" : task.message || "创建预设未完成"}`,
        )
        .join("；"),
    );
    setPendingCreate(updates.remaining);
  }, [pendingCreate, tasks.data, setNotice]);
  useEffect(() => {
    setDraft(null);
    setConfirm(null);
    setConfirmedPreview(undefined);
    setAll(false);
    setLimit(30);
  }, [id]);
  const run = async (action: () => Promise<unknown>) => {
    await act(action);
    await detail.refetch();
  };
  function editItem(
    canonical: string,
    hash: string | null,
    row?: ResourceRecord,
  ) {
    const items = draft || preset?.items || [];
    if (hash === null) setDraft(items.filter((i) => i.canonical !== canonical));
    else {
      const old = items.find((i) => i.canonical === canonical);
      if (!old && !row) return;
      const changed: PresetItem = old
        ? { ...old, hash }
        : {
            category: slotOfResource(row!).category,
            heroId: row!.entityId,
            sectionKey: row!.section,
            canonical,
            hash,
            displayName: row!.canonical,
          };
      changed.displayName =
        row?.files.find((f) => f.hash === hash)?.sourceName ||
        changed.displayName;
      setDraft([...items.filter((i) => i.canonical !== canonical), changed]);
    }
  }
  const savedChanges = (detail.data?.changes || []).filter(
    (c) => all || c.changed || c.issues.length,
  );
  // 新增部位在保存前也需要可见，放在分页首部以便继续选择候选或撤回。
  const additions = (draft || [])
    .filter((item) => !savedSlots.has(item.canonical))
    .map((item) => {
      const row = byCanonical.get(item.canonical);
      const currentHash = row?.disabled ? null : (row?.activeHash ?? null);
      return {
        item,
        savedPath: null,
        currentHash,
        currentPath:
          row?.files.find((file) => file.hash === currentHash)?.path ?? null,
        changed: item.hash !== (currentHash ?? ""),
        issues: [] as string[],
      };
    });
  const changes = [...additions, ...savedChanges];
  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">PRESETS</div>
          <h1>预设</h1>
          <p>保存搭配和范围，应用前检查每个变更。</p>
          {!appService.native && (
            <p className="muted" role="status">
              浏览器预览 · 仅本页模拟，不写入桌面数据或文件；刷新后清空。
            </p>
          )}
        </div>
        <button
          className="button primary"
          onClick={() => {
            setCreate(true);
          }}
        >
          创建预设
        </button>
      </div>
      {pendingCreate.map((taskId) => {
        const createTask = tasks.data?.find((task) => task.id === taskId);
        return (
          <div className="inline-notice" role="status" key={taskId}>
            {createTask?.title && `${createTask.title} · `}
            {createTask?.message || "创建预设已加入任务中心"}
            {createTask?.total != null &&
              ` · ${createTask.done} / ${createTask.total}`}
            <span> · 可在任务中心查看进度。</span>
            {createTask?.canCancel && (
              <button
                className="text-button"
                disabled={busy}
                onClick={() =>
                  void act(
                    () => appService.cancel(taskId),
                    "已请求取消创建预设",
                  )
                }
              >
                取消创建
              </button>
            )}
          </div>
        );
      })}
      <div className="presets-layout">
        <div className="preset-list">
          {snapshot.settings.presets.map((p) => (
            <button
              className={`quick-card ${id === p.id ? "selected" : ""}`}
              key={p.id}
              onClick={() => setId(p.id)}
            >
              <strong>{p.name}</strong>
            </button>
          ))}
          {!snapshot.settings.presets.length && (
            <p>还没有预设。保存当前搭配开始使用。</p>
          )}
        </div>
        <section className="settings-card preset-detail">
          {!id ? (
            <p>选择一个预设查看内容。</p>
          ) : detail.isPending ? (
            <p>正在校验图片与槽位…</p>
          ) : detail.error ? (
            <p role="alert">{String(detail.error)}</p>
          ) : (
            preset && (
              <>
                <h2>
                  {preset.name} {preset.locked ? "· 已锁定" : ""}
                </h2>
                <p>
                  {preset.scope === "global"
                    ? "全局搭配"
                    : `固定局部范围 · ${preset.items.length} 个槽位`}
                </p>
                <div className="action-row">
                  <button
                    className="button primary"
                    disabled={busy || !detail.data?.canApply || !!draft}
                    onClick={() => {
                      setConfirmedPreview(detail.data);
                      setConfirmedRevision(
                        detail.data?.catalogRevision ?? catalogRevision,
                      );
                      setConfirm("apply");
                    }}
                  >
                    查看应用清单
                  </button>
                  <button
                    className="button"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        const p = await service.copy(id);
                        setId(p.id);
                      })
                    }
                  >
                    复制
                  </button>
                  <button
                    className="button"
                    disabled={busy}
                    onClick={() =>
                      void run(() => service.lock(id, !preset.locked))
                    }
                  >
                    {preset.locked ? "解锁" : "锁定"}
                  </button>
                  <button
                    className="button"
                    disabled={busy || preset.locked}
                    onClick={() => {
                      setDraft(preset.items);
                      setAll(true);
                      setEditingName(preset.name);
                    }}
                  >
                    编辑 / 修复
                  </button>
                  <button
                    className="text-button danger"
                    disabled={busy || preset.locked}
                    onClick={() => setConfirm("delete")}
                  >
                    删除
                  </button>
                </div>
                {!!detail.data?.issues.length && (
                  <div className="inline-notice" role="alert">
                    {detail.data.issues.length}{" "}
                    个问题阻止整批应用。请编辑并修复。
                    <ul>
                      {detail.data.issues.map((e, i) => (
                        <li key={i}>{e}</li>
                      ))}
                    </ul>
                  </div>
                )}
                {draft && (
                  <div className="field">
                    <label>
                      预设名称
                      <input
                        value={editingName}
                        onChange={(e) => setEditingName(e.target.value)}
                      />
                    </label>
                    <div className="action-row">
                      <button
                        className="button primary"
                        disabled={busy || preset.locked || !editingName.trim()}
                        onClick={() =>
                          void run(async () => {
                            await service.update(id, editingName, draft);
                            setDraft(null);
                          })
                        }
                      >
                        保存编辑
                      </button>
                      <button className="button" onClick={() => setDraft(null)}>
                        取消编辑
                      </button>
                    </div>
                  </div>
                )}
                {draft && preset.scope === "local" && (
                  <PresetSlotAdder
                    resources={rows}
                    contains={(row) => draftByCanonical.has(row.canonical)}
                    onAdd={(row) =>
                      editItem(
                        row.canonical,
                        row.disabled ? "" : row.activeHash || "",
                        row,
                      )
                    }
                  />
                )}
                <label className="check">
                  <input
                    type="checkbox"
                    checked={all}
                    onChange={(e) => {
                      setAll(e.target.checked);
                      setLimit(30);
                    }}
                  />
                  显示全部保存范围（{detail.data?.changes.length} 个槽位）
                </label>
                <p>
                  {detail.data?.changes.filter((c) => c.changed).length}{" "}
                  个实际变更
                </p>
                <div className="preset-items">
                  {changes.slice(0, limit).map((c) => {
                    const row = byCanonical.get(c.item.canonical);
                    const item =
                      draftByCanonical.get(c.item.canonical) || c.item;
                    const removed =
                      draft && !draftByCanonical.has(c.item.canonical);
                    const selectedPath = !item.hash
                      ? row?.originalUrl
                      : (row?.files.find((f) => f.hash === item.hash)?.path ??
                        (item.hash === c.item.hash ? c.savedPath : null));
                    return (
                      <div
                        className={`preset-item ${removed ? "removed" : ""}`}
                        key={c.item.canonical}
                      >
                        <strong>
                          {row
                            ? `${row.entityName} · ${row.variantLabel} · ${row.resourceLabel}`
                            : c.item.displayName || c.item.canonical}
                        </strong>
                        <code>{c.item.canonical}</code>
                        <div className="preset-images">
                          <div>
                            <AssetImage
                              thumbnail
                              revision={item.hash}
                              path={selectedPath}
                              label={draft ? "编辑中的图片" : "保存的图片"}
                            />
                            <small>
                              {draft
                                ? savedSlots.has(item.canonical)
                                  ? "编辑中"
                                  : "新增"
                                : "保存"}
                              ：{item.hash ? item.displayName : "原版"}
                            </small>
                          </div>
                          <div>
                            <AssetImage
                              thumbnail
                              revision={c.currentHash}
                              path={
                                c.currentHash ? c.currentPath : row?.originalUrl
                              }
                              label="当前图片"
                            />
                            <small>
                              当前：{c.currentHash ? "Mod" : "原版"}
                            </small>
                          </div>
                        </div>
                        {!!c.issues.length && (
                          <p className="danger">{c.issues.join("；")}</p>
                        )}
                        {draft && (
                          <div className="action-row">
                            <ThemedSelect
                              label={`修复 ${c.item.canonical}`}
                              value={removed ? "__removed" : item.hash}
                              onValueChange={(v) =>
                                editItem(c.item.canonical, v, row)
                              }
                              options={[
                                { value: "", label: "原版" },
                                ...(removed
                                  ? [{ value: "__removed", label: "已移除" }]
                                  : []),
                                ...(item.hash &&
                                !row?.files.some((f) => f.hash === item.hash)
                                  ? [
                                      {
                                        value: item.hash,
                                        label: `缺失：${item.displayName}`,
                                      },
                                    ]
                                  : []),
                                ...(row?.files || []).map((f) => ({
                                  value: f.hash,
                                  label: f.sourceName,
                                })),
                              ]}
                            />
                            <button
                              className="text-button danger"
                              onClick={() => editItem(c.item.canonical, null)}
                            >
                              移除项
                              {preset.scope === "local" ? "并缩小范围" : ""}
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
                {changes.length > limit && (
                  <button
                    className="button"
                    onClick={() => setLimit((n) => n + 30)}
                  >
                    显示更多
                  </button>
                )}
              </>
            )
          )}
        </section>
      </div>
      {notice && <p role="status">{notice}</p>}
      {create && (
        <CreatePresetDialog
          resources={rows}
          onClose={() => setCreate(false)}
          onQueued={(taskId) => {
            setPendingCreate((old) => [...old, taskId]);
            setCreate(false);
          }}
        />
      )}
      {confirm && preset && (
        <PresetConfirmationDialog
          kind={confirm}
          preset={preset}
          preview={confirmedPreview}
          stale={staleConfirmation}
          busy={busy}
          notice={notice}
          onClose={() => setConfirm(null)}
          onConfirm={() =>
            void run(async () => {
              if (confirm === "delete") {
                await service.remove(id);
                setId("");
              } else await service.apply(id, confirmedRevision);
              setConfirm(null);
            })
          }
        />
      )}
    </>
  );
}
