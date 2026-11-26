// 包中的 Mod 按资源库层级展示，身份和哈希仍由原导入导出协议负责。
import { useEffect, useRef, useState } from "react";
import type { ResourceRecord } from "../core/ipc/generated/ResourceRecord";
import { IPC } from "../core/ipc/commands";
import { useActions } from "../hooks/useApp";
import { Badge } from "../shared/Ui";
import { labels, type Route } from "../core/domain/resources";
import { ResourceSlotSelect } from "../shared/ResourceSlotSelect";
import { HierarchicalSelection } from "../shared/HierarchicalSelection";
import { ZoomableAssetImage } from "../shared/ZoomableAssetImage";
import {
  importCandidateGroups,
  importCandidateStatus,
} from "../core/domain/importConflicts";
import { ImportConflictDetails } from "./ImportConflictDetails";

function QueueImage({
  queue,
  id,
  path,
}: {
  queue: string;
  id: string;
  path?: string;
}) {
  const { api } = useActions();
  const [source, setSource] = useState(path);
  const [error, setError] = useState("");
  const container = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (path || !queue || !container.current) return;
    let disposed = false;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      void api
        .command(IPC.package_import_queue_preview_image, {
          args: { queueId: queue, itemId: id },
        })
        .then((value) => {
          if (!disposed) setSource(value);
        })
        .catch((reason) => {
          if (!disposed) setError(String(reason));
        });
    });
    observer.observe(container.current);
    return () => {
      disposed = true;
      observer.disconnect();
    };
  }, [api, queue, id, path]);
  return (
    <div ref={container} title={error}>
      <ZoomableAssetImage
        path={source}
        label="候选缩略图"
        className="package-thumbnail"
      />
    </div>
  );
}

export function PackageSelection({
  rows,
  selected,
  onSelect,
  resources,
  queue,
  onTarget,
  contextRows = rows,
  onReview,
  onLocate,
  disabled = false,
}: {
  rows: any[];
  selected: Set<string>;
  onSelect: (selection: Set<string>) => void;
  resources: ResourceRecord[];
  queue: string;
  onTarget?: (id: string, row: ResourceRecord | null) => void;
  contextRows?: any[];
  onReview?: (selection: Set<string>) => Promise<void>;
  onLocate?: (id: string) => void;
  disabled?: boolean;
}) {
  const [detailId, setDetailId] = useState("");
  const [detailPending, setDetailPending] = useState(false);
  const [locating, setLocating] = useState("");
  const [treeRevision, setTreeRevision] = useState(0);
  const detailPane = useRef<HTMLDivElement>(null);
  const anchors = useRef(new Map<string, HTMLButtonElement>());
  const groups = importCandidateGroups(contextRows, resources);
  const byRow = new Map(
    groups.flatMap((group) =>
      group.rows.map((row) => [row.id, group] as const),
    ),
  );
  const detail = groups.find((group) =>
    group.rows.some((row) => row.id === detailId),
  );
  function openDetails(id: string) {
    setDetailId(id);
    requestAnimationFrame(() => {
      detailPane.current?.scrollIntoView({
        block: "start",
        behavior: "smooth",
      });
      detailPane.current?.focus({ preventScroll: true });
    });
  }
  function locate(id: string) {
    onLocate?.(id);
    setLocating(id);
    // 重建树以展开先前折叠的分支，再定位真实条目按钮。
    setTreeRevision((value) => value + 1);
  }
  useEffect(() => {
    if (!locating) return;
    const frame = requestAnimationFrame(() => {
      const anchor = anchors.current.get(locating);
      if (!anchor) return;
      anchor.scrollIntoView({ block: "center", behavior: "smooth" });
      anchor.focus({ preventScroll: true });
      setLocating("");
    });
    return () => cancelAnimationFrame(frame);
  }, [locating, rows, treeRevision]);
  const items = rows.map((row) => {
    const meta = row.meta || row;
    const resource = byRow.get(row.id)?.resource;
    // 选择树按工作区展示归属组织，meta 中的存储分类继续原样用于提交。
    const category = resource?.category || meta.category || "other";
    const sectionKey = meta.sectionKey || resource?.section || "unclassified";
    const canonical = meta.canonical || "unclassified";
    const entityId = meta.entityId || meta.entityName || "unknown";
    return {
      id: String(row.id),
      path: [
        {
          key: category,
          label: labels[category as Route] || meta.categoryName || "其他资源",
        },
        {
          key: entityId,
          label:
            resource?.entityName ||
            meta.entityName ||
            meta.entityId ||
            "无法识别",
        },
        {
          key: sectionKey,
          label: resource?.sectionLabel || meta.sectionName || sectionKey,
        },
        {
          key: canonical,
          label: [
            resource?.resourceLabel || meta.resourceName || canonical,
            resource?.variantLabel,
          ]
            .filter(Boolean)
            .join(" · "),
        },
      ],
      label: meta.sourceName || canonical,
      description: canonical,
      disabled: row.status === "error" || row.phase === "completed",
      value: { row, meta },
    };
  });

  return (
    <div className="package-rows">
      {detail && (
        <div ref={detailPane} tabIndex={-1}>
          <ImportConflictDetails
            group={detail}
            rows={contextRows}
            selected={selected}
            disabled={disabled}
            onSelect={onSelect}
            onReview={onReview}
            onLocate={locate}
            onPendingChange={setDetailPending}
          />
        </div>
      )}
      <fieldset
        className="import-selection-controls"
        disabled={disabled || detailPending}
      >
        <HierarchicalSelection
          key={treeRevision}
          label="Mod 文件选择"
          items={items}
          selected={selected}
          onSelect={onSelect}
          className="package-tree"
          renderPreview={(item) => {
            const { row, meta } = item.value;
            return (
              <QueueImage
                queue={row.path ? "" : queue}
                id={row.id}
                path={row.previewUrl || meta.previewUrl}
              />
            );
          }}
          renderAccessory={(item) => {
            const { row, meta } = item.value;
            return (
              <>
                <Badge>{importCandidateStatus(row)}</Badge>
                <button
                  type="button"
                  className="text-button import-conflict-locate"
                  ref={(element) => {
                    if (element) anchors.current.set(String(row.id), element);
                    else anchors.current.delete(String(row.id));
                  }}
                  aria-expanded={
                    !!detail &&
                    detail.rows.some((candidate) => candidate.id === row.id)
                  }
                  onClick={() => openDetails(String(row.id))}
                >
                  候选与问题明细
                </button>
                {row.error && <small className="danger">{row.error}</small>}
                {row.result?.reason && (
                  <small className="danger">{row.result.reason}</small>
                )}
                {row.path &&
                  row.status !== "error" &&
                  row.phase !== "completed" &&
                  onTarget && (
                    <div className="package-classification">
                      <ResourceSlotSelect
                        resources={resources}
                        value={
                          meta.sectionKey === "temporary"
                            ? ""
                            : meta.sectionKey + "/" + meta.canonical
                        }
                        onChange={(resource) => onTarget(row.id, resource)}
                        allowTemporary
                      />
                    </div>
                  )}
              </>
            );
          }}
        />
      </fieldset>
    </div>
  );
}
