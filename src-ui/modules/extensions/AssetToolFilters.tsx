// Modified by OpenAI - 2026-12-10
// 使用宿主分类组织筛选与可重复匹配的范围方案；修改于 2026-11-27。
import { useState } from "react";
import { SearchInput } from "../../shared/SearchInput";
import {
  Bookmark,
  ChevronRight,
  FolderTree,
  Layers,
  Plus,
  Save,
  Trash2,
} from "lucide-react";
import {
  assetScopeQueries,
  assetCategoryOptions,
  type AssetQuery,
} from "../../core/domain/assetWorkbench";
import type { AssetToolWorkbench } from "./AssetToolWorkbench";

export function AssetToolFilters({ model }: { model: AssetToolWorkbench }) {
  const { query, data, setQuery } = model;
  const assetCategories = model.categories || assetCategoryOptions();
  const [entitySearch, setEntitySearch] = useState("");
  const [scopeName, setScopeName] = useState("");
  const [combined, setCombined] = useState(false);
  const categoryCounts = new Map(
    data.facets.categories.map((category) => [category.key, category.count]),
  );
  const categories = [
    ...assetCategories,
    { key: "ui", label: "界面素材" },
    { key: "unclassified", label: "其他／未分类图片" },
  ];
  const parts = data.facets.sections.filter(
    (part) => !query.category || part.category === query.category,
  );
  const entities = data.facets.entities.filter(
    (entity) =>
      (!query.category || entity.category === query.category) &&
      (!entitySearch ||
        `${entity.name} ${entity.id}`
          .toLocaleLowerCase()
          .includes(entitySearch.toLocaleLowerCase())),
  );
  const updateList = (key: "sections" | "entityIds", id: string) => {
    const values = query[key] || [];
    setQuery({
      ...query,
      [key]: values.includes(id)
        ? values.filter((value) => value !== id)
        : [...values, id],
    });
  };
  const name =
    scopeName.trim() ||
    (query.category
      ? categories.find((category) => category.key === query.category)?.label
      : "全部图片") ||
    "当前范围";
  const save = () => {
    void model.saveScope(name, combined);
  };
  const scopeHint = (value: AssetQuery) =>
    [
      categories.find((category) => category.key === value.category)?.label ||
        "全部分类",
      value.entityIds?.length ? `${value.entityIds.length} 个对象` : "",
      value.sections?.length ? `${value.sections.length} 个部位` : "",
      value.search || "",
      value.ids?.length ? `${value.ids.length} 张指定图片` : "",
    ]
      .filter(Boolean)
      .join(" · ");
  return (
    <aside className="asset-tool-filters" aria-label="分类与提取范围">
      <div className="asset-tool-pane-title">
        <FolderTree size={15} />
        <h2>分类与范围</h2>
        <button className="text-button" onClick={() => setQuery({})}>
          重置
        </button>
      </div>
      <div className="asset-tool-filter-scroll">
        <nav className="asset-tool-category-nav" aria-label="APMM 资源分类">
          <button
            className={!query.category ? "selected" : ""}
            onClick={() => setQuery({})}
          >
            <Layers size={15} />
            <span>全部图片</span>
            <small>
              {data.facets.categories
                .reduce((sum, item) => sum + item.count, 0)
                .toLocaleString()}
            </small>
          </button>
          <p className="asset-tool-group-label">APMM 资源</p>
          {categories.map((category, index) => (
            <div key={category.key}>
              {index === assetCategories.length && (
                <p className="asset-tool-group-label">游戏素材</p>
              )}
              <button
                className={query.category === category.key ? "selected" : ""}
                onClick={() => {
                  setQuery({
                    ...query,
                    category: category.key,
                    entityIds: [],
                    sections: [],
                    ids: undefined,
                  });
                  setEntitySearch("");
                }}
              >
                <span>{category.label}</span>
                <small>
                  {(categoryCounts.get(category.key) || 0).toLocaleString()}
                </small>
                <ChevronRight size={12} />
              </button>
            </div>
          ))}
        </nav>
        <details className="asset-tool-filter-group" open>
          <summary>
            资源部位{" "}
            <small>
              {query.sections?.length
                ? `已选 ${query.sections.length}`
                : "可多选"}
            </small>
          </summary>
          <div className="asset-tool-checkbox-list">
            {parts.length ? (
              parts.map((part) => (
                <label key={`${part.category}:${part.key}`}>
                  <input
                    type="checkbox"
                    checked={!!query.sections?.includes(part.key)}
                    onChange={() => updateList("sections", part.key)}
                  />
                  <span>{part.label}</span>
                  <small>{part.count}</small>
                </label>
              ))
            ) : (
              <p className="muted">当前分类没有可选部位。</p>
            )}
          </div>
        </details>
        <details
          className="asset-tool-filter-group"
          open={!!query.entityIds?.length || undefined}
        >
          <summary>
            角色与对象{" "}
            <small>
              {query.entityIds?.length
                ? `已选 ${query.entityIds.length}`
                : "名称／ID"}
            </small>
          </summary>
          <SearchInput
            aria-label="查找角色与对象"
            placeholder="查找名称或 ID"
            value={entitySearch}
            onChange={(event) => setEntitySearch(event.target.value)}
          />
          <div className="asset-tool-checkbox-list">
            {entities.map((entity) => (
              <label key={`${entity.category}/${entity.id}`}>
                <input
                  type="checkbox"
                  checked={!!query.entityIds?.includes(entity.id)}
                  onChange={() => updateList("entityIds", entity.id)}
                />
                <span>
                  {entity.name || entity.id}
                  <small>{entity.name !== entity.id ? entity.id : ""}</small>
                </span>
                <small>{entity.count}</small>
              </label>
            ))}
            {!entities.length && (
              <p className="muted">当前范围没有可选对象。</p>
            )}
          </div>
        </details>
        <section className="asset-tool-saved-scopes">
          <h3>
            <Bookmark size={14} />
            我的范围方案 <small>{model.scopes.length}</small>
          </h3>
          {!model.scopes.length && (
            <p className="muted">保存筛选条件，游戏更新后重新匹配新图片。</p>
          )}
          {model.scopes.map((scope) => (
            <article key={scope.id}>
              <button
                className="asset-tool-saved-name"
                onClick={() => void model.viewScope(scope)}
                disabled={model.pending || !model.supported}
                title={assetScopeQueries(scope).map(scopeHint).join(" ＋ ")}
              >
                <strong>{scope.name}</strong>
                <small>
                  {assetScopeQueries(scope).length > 1
                    ? `${assetScopeQueries(scope).length} 个范围组合`
                    : scopeHint(scope.query)}
                </small>
              </button>
              <button
                className="icon-button"
                title="加入待处理范围"
                aria-label={`加入方案 ${scope.name}`}
                disabled={!model.supported || model.pending}
                onClick={() => model.addRange(scope)}
              >
                <Plus size={14} />
              </button>
              <button
                className="icon-button"
                title="删除方案"
                aria-label={`删除方案 ${scope.name}`}
                disabled={!model.supported || model.pending}
                onClick={() => void model.removeSavedScope(scope.id)}
              >
                <Trash2 size={13} />
              </button>
            </article>
          ))}
        </section>
      </div>
      <div className="asset-tool-range-save">
        <input
          aria-label="范围方案名称"
          value={scopeName}
          onChange={(event) => setScopeName(event.target.value)}
          placeholder="给这个范围起个名字"
          maxLength={80}
        />
        <label className="asset-tool-inline-check">
          <input
            type="checkbox"
            checked={combined}
            onChange={(event) => setCombined(event.target.checked)}
          />
          保存待处理的组合范围
        </label>
        <div>
          <button
            className="button"
            disabled={
              model.pending ||
              !model.supported ||
              (combined &&
                ((!model.ranges.length && !model.selected.length) ||
                  !!model.excludedCount))
            }
            onClick={save}
          >
            <Save size={14} />
            保存方案
          </button>
          <button
            className="button"
            disabled={!model.canAddRange || model.pending}
            onClick={() => model.addCurrentRange(name)}
          >
            <Plus size={14} />
            加入清单
          </button>
        </div>
      </div>
    </aside>
  );
}
