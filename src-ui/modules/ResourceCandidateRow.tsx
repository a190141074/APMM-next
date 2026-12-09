// 原版、候选、比较和管理按钮共用同一布局，列表模式仅控制标题、选择和候选数量。
// 修改日期：2026-11-26。单张补图保持精确范围，并支持进入资产工作台。
// 修改日期：2026-11-28。皮肤标题下不重复标记；资产与定位位于原图左侧，原版和候选之间独立分隔。
// 修改日期：2026-12-08。详情的紧凑样式与候选数量独立控制，保留部位标题和完整操作。
import {
  Plus,
  Check,
  FolderOpen,
  Maximize2,
  MoreHorizontal,
  LoaderCircle,
  Images,
} from "lucide-react";
import type { ResourceRecord } from "../core/ipc/generated/ResourceRecord";
import type { useResourceActions } from "../hooks/useResourceActions";
import { AssetImage, Badge } from "../shared/Ui";
import { IPC } from "../core/ipc/commands";
import { resourceGroupKey } from "../core/domain/resources";
import { openAssetWorkbench } from "../core/domain/assetWorkbenchNavigation";
export function ResourceCandidateRow({
  row: r,
  actions,
  byPart = false,
  showVariant = byPart,
  focusKey,
  compact = false,
  candidateLimit = compact ? 3 : null,
  showEntityName = compact && !byPart,
  selected,
  onSelect,
  onMore,
}: {
  row: ResourceRecord;
  actions: ReturnType<typeof useResourceActions>;
  byPart?: boolean;
  showVariant?: boolean;
  focusKey?: string;
  compact?: boolean;
  candidateLimit?: number | null;
  showEntityName?: boolean;
  selected?: boolean;
  onSelect?: () => void;
  onMore?: () => void;
}) {
  const {
    api,
    act,
    apply,
    pendingTargets,
    setZoom,
    setManage,
    addCandidate,
    addingKey,
  } = actions;
  const { outimgPath } = r;
  // null 是还原目标；必须区分已登记的还原与没有待处理操作。
  const applying = Object.hasOwn(pendingTargets, r.key);
  const target = pendingTargets[r.key];
  return (
    <article
      id={`${compact ? "list-part" : "part"}-${r.key}`}
      data-resource-view-key={resourceGroupKey(r)}
      data-drop-resource-key={
        r.applicationSlot && r.section !== "temporary" ? r.key : undefined
      }
      data-applying={applying || undefined}
      className={`part-row ${compact ? "compact-part" : ""} ${selected ? "selected" : ""} ${r.key === focusKey ? "search-focus" : ""}`}
      key={r.key}
    >
      <div className="part-identity">
        {onSelect && (
          <button
            className={`list-select ${selected ? "checked" : ""}`}
            aria-label={`选择 ${r.entityName}`}
            aria-pressed={!!selected}
            onClick={onSelect}
          >
            {selected && <Check size={12} />}
          </button>
        )}
        <h3>
          {showEntityName
            ? r.entityName
            : r.resourceLabel || r.sectionLabel}
        </h3>
        {showVariant && <Badge>{r.variantLabel}</Badge>}
        <code>{r.fullName}</code>
        <small className="resource-row-status" role="status" aria-atomic="true">
          {applying ? (
            <>
              <LoaderCircle
                size={12}
                className="resource-pending-spinner"
                aria-hidden="true"
              />
              {target === null ? "还原处理中…" : "应用处理中…"}
            </>
          ) : (
            <>
              {r.files.length} 个候选 {r.disabled ? "· 已禁用" : ""}
            </>
          )}
        </small>
        {(!r.originalUrl || r.originalStatus === "cache") && (
          <button
            className="text-button"
            onClick={() =>
              void act(() =>
                api.task("aux-run", "补齐本地原图", {
                  command: "extract",
                  name: r.canonical,
                }),
              )
            }
          >
            {r.originalUrl ? "提取无损原图" : "补齐本地原图"}
          </button>
        )}
        {r.disabled && (
          <button
            className="text-button"
            onClick={() =>
              void act(() =>
                api.command(IPC.mod_set_disabled, {
                  args: {
                    heroId: r.entityId,
                    sectionKey: r.section,
                    canonical: r.canonical,
                  },
                  disabled: false,
                }),
              )
            }
          >
            启用资源
          </button>
        )}
      </div>
      {(r.section !== "temporary" || outimgPath) && (
        <div className="candidate-resource-actions">
          {r.section !== "temporary" && (
            <button
              type="button"
              className="candidate-asset"
              aria-label={`资产 ${r.canonical}`}
              title="在资产工具中查看"
              onClick={() =>
                openAssetWorkbench({
                  resourceKey: r.key,
                  category: r.category,
                  entityId: r.entityId,
                  section: r.section,
                })
              }
            >
              <Images size={15} />
              <span>资产</span>
            </button>
          )}
          <button
            type="button"
            className="candidate-reveal"
            aria-label={"定位原图文件 " + r.canonical}
            title={
              outimgPath
                ? "在文件资源管理器中定位原图"
                : "尚未提取本地 outimg 原图"
            }
            disabled={!outimgPath}
            onClick={() =>
              outimgPath &&
              void act(() =>
                api.command(IPC.outimg_reveal, { path: outimgPath }),
              )
            }
          >
            <FolderOpen size={15} />
            <span>定位</span>
          </button>
        </div>
      )}
      <div className="candidate-strip" aria-busy={applying}>
        <div
          className={`candidate ${!r.activeHash || r.disabled ? "applied" : ""} ${applying && target === null ? "is-pending" : ""}`}
        >
          <button
            className="candidate-apply"
            aria-label={`还原 ${r.canonical}`}
            title={`原版 · ${!r.activeHash || r.disabled ? "当前应用" : "点击还原"}`}
            disabled={applying || r.category === "temporary"}
            aria-busy={applying && target === null}
            aria-pressed={!r.activeHash || r.disabled}
            onClick={() => void apply([r], null)}
          >
            <AssetImage
              thumbnail
              path={r.originalUrl}
              label={`${r.resourceLabel}原版`}
              status={r.originalStatus}
            />
            {applying && target === null && (
              <span className="candidate-pending-overlay" aria-hidden="true">
                <LoaderCircle size={18} className="resource-pending-spinner" />
                <span>还原中</span>
              </span>
            )}
            <strong>原版</strong>
            <small>
              {!r.activeHash || r.disabled ? (
                <>
                  <Check size={12} />
                  当前应用
                </>
              ) : (
                "点击还原"
              )}
            </small>
          </button>
          <button
            className="candidate-tool"
            title={`放大原版 ${r.canonical}`}
            onClick={() => setZoom({ row: r })}
          >
            <Maximize2 size={14} />
          </button>
        </div>
        <span className="candidate-divider" aria-hidden="true" />
        {r.files.slice(0, candidateLimit ?? undefined).map((f) => (
          <div
            className={`candidate ${!r.disabled && r.activeHash === f.hash ? "applied" : ""} ${applying && target === f.hash ? "is-pending" : ""}`}
            key={f.hash}
          >
            <button
              className="candidate-apply"
              title={`${f.sourceName}\n${f.hash}`}
              aria-label={`应用 ${f.sourceName} ${f.hash.slice(0, 8)}`}
              disabled={applying || r.disabled || r.category === "temporary"}
              aria-busy={applying && target === f.hash}
              aria-pressed={!r.disabled && r.activeHash === f.hash}
              onClick={() => void apply([r], f.hash)}
            >
              <AssetImage
                thumbnail
                path={f.path}
                revision={f.hash}
                label={f.sourceName}
              />
              {applying && target === f.hash && (
                <span className="candidate-pending-overlay" aria-hidden="true">
                  <LoaderCircle
                    size={18}
                    className="resource-pending-spinner"
                  />
                  <span>应用中</span>
                </span>
              )}
              <strong>{f.sourceName}</strong>
              <small>
                {!r.disabled && r.activeHash === f.hash ? (
                  <>
                    <Check size={12} />
                    当前应用
                  </>
                ) : (
                  `候选 · ${f.hash.slice(0, 8)}`
                )}
              </small>
            </button>
            <div className="candidate-tools">
              <button
                title={`比较 ${f.sourceName}`}
                onClick={() => setZoom({ row: r, file: f })}
              >
                <Maximize2 size={14} />
              </button>
              <button
                title={`管理 ${f.sourceName}`}
                onClick={() => setManage({ row: r, file: f })}
              >
                <MoreHorizontal size={16} />
              </button>
            </div>
          </div>
        ))}
        {r.applicationSlot && r.section !== "temporary" && (
          <button
            className="candidate-add"
            disabled={addingKey === r.key}
            aria-busy={addingKey === r.key}
            onClick={() => void addCandidate(r)}
          >
            {addingKey === r.key ? (
              <LoaderCircle size={25} className="resource-pending-spinner" />
            ) : (
              <Plus size={25} />
            )}
            <span>{addingKey === r.key ? "正在添加…" : "添加候选"}</span>
            <small>导入 PNG</small>
          </button>
        )}
        {onMore && (
          <button
            className="candidate-more"
            onClick={onMore}
            aria-label={`更多 ${r.canonical}`}
          >
            <MoreHorizontal size={20} />
            <span>更多</span>
            {r.files.length > 3 && <small>共 {r.files.length} 个候选</small>}
          </button>
        )}
      </div>
    </article>
  );
}
