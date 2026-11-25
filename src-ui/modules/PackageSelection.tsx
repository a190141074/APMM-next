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
}: {
  rows: any[];
  selected: Set<string>;
  onSelect: (selection: Set<string>) => void;
  resources: ResourceRecord[];
  queue: string;
  onTarget?: (id: string, row: ResourceRecord | null) => void;
}) {
  const known = new Map(resources.map((resource) => [resource.key, resource]));
  const items = rows.map((row) => {
    const meta = row.meta || row;
    const resource = known.get(meta.sectionKey + "/" + meta.canonical);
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
            resource?.entityName || meta.entityName || meta.entityId || "无法识别",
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
      <HierarchicalSelection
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
              <Badge>
                {row.phase === "completed"
                  ? "已完成"
                  : row.status === "duplicate"
                  ? "相同文件"
                  : row.status === "error"
                    ? "无法导入"
                    : row.conflict
                      ? "同部位新候选"
                      : "可处理"}
              </Badge>
              {row.error && <small className="danger">{row.error}</small>}
              {row.result?.reason && <small className="danger">{row.result.reason}</small>}
              {row.path && row.status !== "error" && row.phase !== "completed" && onTarget && (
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
    </div>
  );
}
