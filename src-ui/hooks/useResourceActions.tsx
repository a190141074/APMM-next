// Modified by OpenAI - 2026-12-10
// 详情和直接展开列表共享候选操作；应用仍经既有 IPC，持久状态来自工作区快照。
import { useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { ResourceRecord } from "../core/ipc/generated/ResourceRecord";
import type { ModFile } from "../core/ipc/generated/ModFile";
import type { WorkspaceSnapshot } from "../core/ipc/generated/WorkspaceSnapshot";
import { syncTaskCompletion, useActions } from "./useApp";
import { dropSummary, rowTarget } from "../core/domain/dropImport";
import { errorText } from "../core/domain/resources";
import { Modal } from "../shared/Ui";
import { ResourceFileActions } from "../modules/ResourceFileActions";
import { PanZoomImage } from "../shared/PanZoomImage";
export function useResourceActions(resources: ResourceRecord[]) {
  const [zoom, setZoom] = useState<{
    row: ResourceRecord;
    file?: ModFile;
  } | null>(null);
  const [manage, setManage] = useState<{
    row: ResourceRecord;
    file: ModFile;
  } | null>(null);
  const [addingKey, setAddingKey] = useState("");
  const client = useQueryClient();
  const lifetime = useRef(new AbortController());
  useEffect(() => {
    lifetime.current = new AbortController();
    return () => lifetime.current.abort();
  }, []);
  const [choices, setChoices] = useState<Record<string, string>>({});
  const {
    api,
    act,
    notice,
    setNotice,
    pending,
    pendingTargets,
    applyResources,
  } = useActions();
  /** 玩家从具体部位选择图片后直接入库。普通添加不会触发空槽自动应用。 */
  const addCandidate = async (row: ResourceRecord) => {
    const catalogRevision = client.getQueryData<WorkspaceSnapshot>([
      "workspace",
    ])?.catalog?.revision;
    const target = rowTarget(row, catalogRevision);
    if (!target) return;
    const release = api.beginFileIntake();
    if (!release) {
      setNotice("请先完成当前导入");
      return;
    }
    const { signal } = lifetime.current;
    setAddingKey(row.key);
    try {
      const chosen = await api.chooseFiles("images");
      const paths = Array.isArray(chosen) ? chosen : chosen ? [chosen] : [];
      if (signal.aborted || !paths.length) return;
      if (
        catalogRevision !==
        client.getQueryData<WorkspaceSnapshot>(["workspace"])?.catalog?.revision
      )
        throw new Error("资源索引已更新，请重新选择部位并添加候选");
      const results = await api.importDrop(
        paths,
        Object.fromEntries(paths.map((path) => [path, target])),
        signal,
        undefined,
        {
          dropMode: false,
          taskTitle: "添加候选",
          catalogRevision,
          onComplete: (task) => {
            void syncTaskCompletion(client, task).catch((error) => {
              if (!signal.aborted)
                setNotice(
                  "添加候选任务已结束，刷新列表失败：" + errorText(error),
                );
            });
          },
        },
      );
      if (!signal.aborted)
        setNotice(
          [
            row.canonical + " · " + dropSummary(results),
            ...results
              .filter((result) => !result.ok)
              .map((result) => result.file + "：" + result.reason),
          ].join("；"),
        );
    } catch (error) {
      if (!signal.aborted) setNotice(errorText(error));
    } finally {
      release();
      if (!signal.aborted) setAddingKey("");
    }
  };
  const zoomFile = zoom?.file
    ? resources
        .find((r) => r.key === zoom.row.key)
        ?.files.find(
          (f) => f.hash === zoom.file?.hash || f.path === zoom.file?.path,
        ) || zoom.file
    : undefined;
  const apply = async (rows: ResourceRecord[], hash?: string | null) => {
    const items = rows.map((r) => ({
      entityId: r.entityId,
      section: r.section,
      canonical: r.canonical,
      hash: hash === undefined ? choices[r.key] || r.activeHash : hash,
    }));
    const committed = await applyResources(items, "应用状态已刷新");
    if (committed)
      setChoices((current) => {
        const next = { ...current };
        rows.forEach((row, index) => {
          const target = items[index].hash;
          if (target === null) delete next[row.key];
          else next[row.key] = target;
        });
        return next;
      });
    return committed;
  };
  return {
    api,
    act,
    notice,
    setNotice,
    pending,
    pendingTargets,
    choices,
    setChoices,
    setZoom,
    setManage,
    addingKey,
    addCandidate,
    apply,
    dialogs: (
      <>
        {manage && (
          <ResourceFileActions {...manage} onClose={() => setManage(null)} />
        )}
        {zoom && (
          <Modal
            open
            onClose={() => setZoom(null)}
            title={`${zoom.row.entityName} · ${zoom.row.variantLabel} · ${zoom.row.resourceLabel}`}
            wide
            className="image-preview-dialog"
          >
            <div className="comparison">
              <div>
                <p>官方原图</p>
                <PanZoomImage
                  path={zoom.row.originalUrl}
                  status={zoom.row.originalStatus}
                  label={zoom.row.canonical}
                />
              </div>
              {zoomFile && (
                <div>
                  <p title={zoomFile.sourceName}>{zoomFile.sourceName}</p>
                  <PanZoomImage
                    path={zoomFile.path}
                    label={zoomFile.sourceName}
                    revision={zoomFile.hash}
                  />
                </div>
              )}
            </div>
          </Modal>
        )}
      </>
    ),
  };
}
