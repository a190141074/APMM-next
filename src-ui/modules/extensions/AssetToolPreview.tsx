// 完整 PNG 预览只改变显示倍率，拖动用于平移画布；修改于 2026-11-27。
import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  ImageOff,
  Layers,
  Maximize2,
  Minus,
  Plus,
  ScanLine,
} from "lucide-react";
import { appService } from "../../core/services/app";
import {
  assetPreviewScale,
  assetStatusLabel,
} from "../../core/domain/assetWorkbench";
import { ASSET_RESOURCE_OPEN_EVENT } from "../../core/domain/assetWorkbenchNavigation";
import type { AssetToolWorkbench } from "./AssetToolWorkbench";

export function AssetToolPreview({ model }: { model: AssetToolWorkbench }) {
  const row = model.focus;
  const stage = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    x: number;
    y: number;
    left: number;
    top: number;
  } | null>(null);
  const [viewport, setViewport] = useState({ width: 300, height: 260 });
  const [natural, setNatural] = useState({ width: 0, height: 0 });
  const [zoom, setZoom] = useState<"fit" | number>("fit");
  const [background, setBackground] = useState("checker");
  const [failed, setFailed] = useState("");
  useEffect(() => {
    setZoom("fit");
    setNatural({ width: 0, height: 0 });
    setFailed("");
  }, [row?.id, row?.sha256, model.previewRevision]);
  useEffect(() => {
    if (!stage.current || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(([entry]) =>
      setViewport({
        width: Math.max(1, entry.contentRect.width - 24),
        height: Math.max(1, entry.contentRect.height - 24),
      }),
    );
    observer.observe(stage.current);
    return () => observer.disconnect();
  }, []);
  const width = natural.width || row?.width || 1;
  const height = natural.height || row?.height || 1;
  const scale = assetPreviewScale(
    width,
    height,
    viewport.width,
    viewport.height,
    zoom,
  );
  const imageRevision = model.previewRevision
    ? `${row?.sha256 || "original"}-preview-${model.previewRevision}`
    : row?.sha256;
  const image = row?.imagePath
    ? appService.image(row.imagePath, false, imageRevision)
    : "";
  const canPreview = row && !["unsupported", "retired"].includes(row.status);
  return (
    <aside className="asset-tool-preview" aria-label="原图预览与信息">
      <div className="asset-tool-pane-title">
        <ScanLine size={15} />
        <h2>原图预览</h2>
        <span className="asset-tool-original-badge">
          {image
            ? ["stale", "retired"].includes(row?.status || "")
              ? "历史原图"
              : "无损 PNG"
            : "按需提取"}
        </span>
      </div>
      <div
        className="asset-tool-preview-toolbar"
        role="group"
        aria-label="原图查看比例"
      >
        <button
          className={`text-button ${zoom === "fit" ? "active" : ""}`}
          onClick={() => setZoom("fit")}
        >
          <Maximize2 size={13} />
          适应
        </button>
        <button
          className={`text-button ${zoom === 1 ? "active" : ""}`}
          onClick={() => setZoom(1)}
        >
          100%
        </button>
        <button
          className="icon-button"
          aria-label="缩小原图"
          onClick={() => setZoom(Math.max(0.1, scale / 1.25))}
        >
          <Minus size={14} />
        </button>
        <small>{Math.round(scale * 100)}%</small>
        <button
          className="icon-button"
          aria-label="放大原图"
          onClick={() => setZoom(Math.min(8, scale * 1.25))}
        >
          <Plus size={14} />
        </button>
      </div>
      <div
        ref={stage}
        className={`asset-tool-preview-stage background-${background}`}
        onDoubleClick={() => setZoom(zoom === 1 ? "fit" : 1)}
        onPointerDown={(event) => {
          if (!image || !stage.current) return;
          drag.current = {
            x: event.clientX,
            y: event.clientY,
            left: stage.current.scrollLeft,
            top: stage.current.scrollTop,
          };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          if (!drag.current || !stage.current) return;
          stage.current.scrollLeft =
            drag.current.left - (event.clientX - drag.current.x);
          stage.current.scrollTop =
            drag.current.top - (event.clientY - drag.current.y);
        }}
        onPointerUp={(event) => {
          drag.current = null;
          if (event.currentTarget.hasPointerCapture(event.pointerId))
            event.currentTarget.releasePointerCapture(event.pointerId);
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
      >
        {image && failed !== image ? (
          <div
            className="asset-tool-preview-canvas"
            style={{ width: width * scale + 24, height: height * scale + 24 }}
          >
            <img
              src={image}
              alt={row?.name || "原图"}
              draggable={false}
              style={{ width: width * scale, height: height * scale }}
              onLoad={(event) =>
                setNatural({
                  width: event.currentTarget.naturalWidth,
                  height: event.currentTarget.naturalHeight,
                })
              }
              onError={() => setFailed(image)}
            />
          </div>
        ) : (
          <div className="asset-tool-preview-empty">
            <ImageOff size={37} />
            <strong>
              {row
                ? failed
                  ? "原图加载失败"
                  : "原图尚未就绪"
                : "选择一张图片"}
            </strong>
            <p>
              {row
                ? "提取后可查看完整尺寸和透明细节。"
                : "浏览素材信息，按需查看无损原图。"}
            </p>
            {canPreview && (
              <button
                className="button"
                disabled={!model.canRun}
                onClick={() => void model.preview(row)}
              >
                获取这张原图
              </button>
            )}
          </div>
        )}
      </div>
      <div className="asset-tool-preview-background">
        <span>透明背景</span>
        <div role="group" aria-label="透明图片预览背景">
          {[
            ["checker", "棋盘"],
            ["light", "浅色"],
            ["dark", "深色"],
          ].map(([key, label]) => (
            <button
              key={key}
              title={label}
              aria-label={`${label}背景`}
              aria-pressed={background === key}
              className={`background-${key}`}
              onClick={() => setBackground(key)}
            />
          ))}
        </div>
      </div>
      <div className="asset-tool-preview-details">
        {row ? (
          <>
            <h3>{row.entityName || row.name}</h3>
            <code className="asset-tool-full-name">{row.name}</code>
            <dl>
              <dt>原始尺寸</dt>
              <dd>
                {row.width && row.height
                  ? `${row.width} × ${row.height} px`
                  : "等待解析"}
              </dd>
              <dt>提取状态</dt>
              <dd>{assetStatusLabel(row.status)}</dd>
              <dt>资源类型</dt>
              <dd>
                {row.kind === "fgui-sprite"
                  ? "FairyGUI 独立素材"
                  : row.kind === "sprite"
                    ? "Unity 精灵"
                    : "二维纹理"}
              </dd>
              <dt>分类部位</dt>
              <dd>{row.section || "未分类"}</dd>
              <dt>所属对象</dt>
              <dd>
                {row.entityId
                  ? `${row.entityName || "未知名称"} · ${row.entityId}`
                  : "—"}
              </dd>
              <dt>来源包</dt>
              <dd title={row.packageName || ""}>
                {row.packageName || "内置资源"}
              </dd>
              <dt>清单版本</dt>
              <dd>{model.data.sourceVersion || "—"}</dd>
              <dt>透明通道</dt>
              <dd>{image ? "RGBA · 保留原透明边" : "提取后验证"}</dd>
            </dl>
            {row.diagnostic && (
              <p className="asset-tool-diagnostic">{row.diagnostic}</p>
            )}
            <div className="asset-tool-preview-actions">
              <button
                className="button"
                disabled={!model.canRun || !canPreview}
                onClick={() => void model.preview(row)}
              >
                {image ? "重新校验并提取" : "获取这张原图"}
              </button>
              {row.atlasId && (
                <button
                  className="button"
                  onClick={() => void model.viewAtlas(row.atlasId!)}
                >
                  <Layers size={13} />
                  来源图集
                </button>
              )}
              {row.resourceKey && (
                <button
                  className="text-button"
                  onClick={() =>
                    window.dispatchEvent(
                      new CustomEvent(ASSET_RESOURCE_OPEN_EVENT, {
                        detail: { resourceKey: row.resourceKey },
                      }),
                    )
                  }
                >
                  在 APMM 中查看
                  <ArrowUpRight size={13} />
                </button>
              )}
            </div>
          </>
        ) : (
          <p className="muted">
            原图与缩略图分别读取；导出保留完整尺寸，不把压缩预览当成无损原图。
          </p>
        )}
      </div>
    </aside>
  );
}
