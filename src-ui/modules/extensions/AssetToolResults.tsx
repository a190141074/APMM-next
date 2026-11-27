// 图片结果只分页浏览，范围全选通过宿主重新解析；修改于 2026-11-27。
import { useState } from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Grid2X2,
  ImageOff,
  List,
  Search,
  Square,
} from "lucide-react";
import { appService } from "../../core/services/app";
import {
  ASSET_PAGE_SIZE,
  assetStatusLabel,
  assetStatusOptions,
} from "../../core/domain/assetWorkbench";
import { ThemedSelect } from "../../shared/ThemedSelect";
import type { AssetToolWorkbench } from "./AssetToolWorkbench";

export function AssetToolResults({ model }: { model: AssetToolWorkbench }) {
  const [view, setView] = useState<"grid" | "list">("grid");
  const { data, query, selected } = model;
  const pages = Math.max(1, Math.ceil(data.total / ASSET_PAGE_SIZE));
  return (
    <section
      className="asset-tool-results"
      aria-label="图片资源结果"
      aria-busy={model.loading}
    >
      <div className="asset-tool-results-toolbar">
        <label className="asset-tool-search">
          <Search size={16} />
          <input
            aria-label="搜索图片名称或 ID"
            placeholder="搜索中文名称、资源名或 ID…"
            value={query.search || ""}
            onChange={(event) =>
              model.setQuery({
                ...query,
                search: event.target.value,
                ids: undefined,
              })
            }
          />
        </label>
        <div className="asset-tool-results-options">
          <span>
            <strong>{data.total.toLocaleString()}</strong> 张图片
          </span>
          <ThemedSelect
            label="图片提取状态"
            value={query.status || ""}
            onValueChange={(status) => model.setQuery({ ...query, status })}
            options={assetStatusOptions}
          />
          <div
            className="asset-tool-view-switch"
            role="group"
            aria-label="结果展示方式"
          >
            <button
              className="icon-button"
              aria-label="图片网格"
              aria-pressed={view === "grid"}
              onClick={() => setView("grid")}
            >
              <Grid2X2 size={15} />
            </button>
            <button
              className="icon-button"
              aria-label="详细列表"
              aria-pressed={view === "list"}
              onClick={() => setView("list")}
            >
              <List size={16} />
            </button>
          </div>
        </div>
        <div className="asset-tool-results-selection">
          <button
            className="text-button"
            disabled={!model.canAddRange || model.pending}
            onClick={() =>
              model.addCurrentRange(
                query.search ? `搜索：${query.search}` : "当前筛选结果",
              )
            }
          >
            <Square size={13} />
            选择全部筛选结果
          </button>
          <small>可跨分类组合，切换筛选保留选择</small>
        </div>
      </div>
      <div className={`asset-tool-results-scroll ${view}`}>
        {!data.items.length && (
          <div className="asset-tool-empty">
            <ImageOff size={34} />
            <h3>
              {model.loading
                ? "正在读取图片清单"
                : data.scannedAt
                  ? "没有匹配的图片"
                  : "先选择你需要的范围"}
            </h3>
            <p>
              {data.scannedAt
                ? "试试调整分类、部位、对象或搜索词。"
                : "选择分类、部位或角色与对象，然后直接加载或提取。"}
            </p>
            {!data.scannedAt && (
              <button
                className="button primary"
                disabled={!model.canPrepare || !!model.running}
                onClick={() => void model.prepare()}
              >
                加载所选范围
              </button>
            )}
            <small>加载只整理本次范围；提取会直接处理所选范围。</small>
          </div>
        )}
        {!!data.items.length && (
          <div className="asset-tool-image-collection" role="list">
            {data.items.map((row) => {
              const checked = selected.includes(row.id);
              return (
                <article
                  role="listitem"
                  key={row.id}
                  tabIndex={0}
                  aria-label={row.name}
                  aria-current={model.focus?.id === row.id ? "true" : undefined}
                  className={`asset-tool-image-card ${checked ? "selected" : ""} ${model.focus?.id === row.id ? "focused" : ""}`}
                  onClick={() => model.setFocus(row)}
                  onKeyDown={(event) => {
                    if (event.target !== event.currentTarget) return;
                    if (event.key === "Enter") model.setFocus(row);
                    if (event.key === " ") {
                      event.preventDefault();
                      model.toggle(row.id);
                    }
                  }}
                >
                  <div className="asset-tool-image-thumb">
                    {row.imagePath ? (
                      <img
                        src={appService.image(row.imagePath, true, row.sha256)}
                        alt=""
                        loading="lazy"
                      />
                    ) : (
                      <div className="asset-tool-image-placeholder">
                        <ImageOff size={23} />
                        <small>{assetStatusLabel(row.status)}</small>
                      </div>
                    )}
                    <button
                      className="asset-tool-image-checkbox"
                      aria-label={`${checked ? "取消选择" : "选择"} ${row.name}`}
                      aria-pressed={checked}
                      onClick={(event) => {
                        event.stopPropagation();
                        model.toggle(row.id);
                      }}
                    >
                      {checked && <Check size={13} />}
                    </button>
                    <span
                      className={`asset-tool-image-status status-${row.status}`}
                    >
                      {row.status === "ready"
                        ? "PNG"
                        : assetStatusLabel(row.status)}
                    </span>
                  </div>
                  <div className="asset-tool-image-identity">
                    <strong title={row.name}>
                      {row.entityName && row.entityName !== row.entityId
                        ? row.entityName
                        : row.name}
                    </strong>
                    <code title={row.name}>{row.name}</code>
                    <span>
                      <small>
                        {row.width && row.height
                          ? `${row.width} × ${row.height}`
                          : "尺寸待解析"}
                      </small>
                      <small>
                        {row.kind === "fgui-sprite"
                          ? "UI 素材"
                          : row.kind === "sprite"
                            ? "精灵"
                            : "纹理"}
                      </small>
                    </span>
                    {view === "list" && (
                      <small className="asset-tool-list-source">
                        {row.packageName || row.section || "来源待解析"}
                      </small>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
      <div className="asset-tool-pagination">
        <small>
          {data.total
            ? `${model.page * ASSET_PAGE_SIZE + 1}–${Math.min((model.page + 1) * ASSET_PAGE_SIZE, data.total)} / ${data.total.toLocaleString()}`
            : "0 张图片"}
        </small>
        <div>
          <button
            className="icon-button"
            aria-label="上一页图片"
            disabled={!model.page || model.loading}
            onClick={() => model.setPage(model.page - 1)}
          >
            <ChevronLeft size={16} />
          </button>
          <span>
            {model.page + 1} / {pages}
          </span>
          <button
            className="icon-button"
            aria-label="下一页图片"
            disabled={model.page >= pages - 1 || model.loading}
            onClick={() => model.setPage(model.page + 1)}
          >
            <ChevronRight size={16} />
          </button>
        </div>
      </div>
    </section>
  );
}
