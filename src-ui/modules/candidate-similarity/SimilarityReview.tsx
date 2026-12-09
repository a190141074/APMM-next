// Modified by OpenAI — 2026-12-09
// 查重按实际槽位展示候选，比较只影响图片视图，勾选仍需后续确认。
import { useState } from "react";
import type { SimilarityPage } from "../../core/ipc/generated/SimilarityPage";
import type { SimilarityCandidate } from "../../core/ipc/generated/SimilarityCandidate";
import { AssetImage } from "../../shared/Ui";
import { PanZoomImage } from "../../shared/PanZoomImage";
import { formatStorageBytes } from "../../core/services/storageUsage";
const kindLabel: Record<string, string> = {
  exact: "文件相同",
  pixels: "像素相同",
  similar: "画面相似",
  reference: "参考图",
};
function candidateLabel(item: SimilarityCandidate) {
  return kindLabel[item.kind] ?? item.kind;
}
export function SimilarityReview({
  page,
  selected,
  onToggle,
  compareIds,
  onCompare,
  disabled = false,
}: {
  page: SimilarityPage;
  selected: ReadonlySet<string>;
  onToggle: (id: string) => void;
  compareIds: string[];
  onCompare: (ids: string[]) => void;
  disabled?: boolean;
}) {
  const [groupId, setGroupId] = useState("");
  const group =
    page.groups.find((item) => item.id === groupId) ?? page.groups[0];
  if (!group)
    return <p className="similarity-empty">当前阈值没有相似候选组。</p>;
  const removable = group.candidates.filter(
    (item) => item.kind !== "reference",
  );
  const remaining = removable.filter((item) => !selected.has(item.id)).length;
  const pair = [0, 1].map(
    (index) =>
      group.candidates.find((item) => item.id === compareIds[index]) ??
      group.candidates[index],
  );
  return (
    <div className="similarity-review">
      <nav className="similarity-groups" aria-label="相似候选分组">
        {page.groups.map((item, index) => (
          <button
            key={item.id}
            className={item.id === group.id ? "active" : ""}
            aria-pressed={item.id === group.id}
            onClick={() => {
              setGroupId(item.id);
              onCompare([]);
            }}
          >
            <strong>
              {index + 1}. {item.slot.canonical}
            </strong>
            <span>
              {item.candidates.length} 张 · 相似度 {item.similarity}%
            </span>
          </button>
        ))}
      </nav>
      <section
        className="similarity-group-content"
        aria-label={group.slot.canonical}
      >
        <h3>{group.slot.canonical}</h3>
        <p>
          相似度 {group.similarity}% ·
          每组至少保留一份候选。画面相似不代表内容可以互相替代。
        </p>
        <div className="similarity-candidates">
          {group.candidates.map((item) => {
            const reference = item.kind === "reference";
            const reasons = reference ? ["参考图片"] : item.protectedReasons;
            const last = !selected.has(item.id) && remaining <= 1 && !reference;
            const blocked = !!reasons.length || last;
            return (
              <article
                key={item.id}
                className={
                  selected.has(item.id)
                    ? "similarity-candidate selected"
                    : "similarity-candidate"
                }
              >
                <AssetImage
                  thumbnail
                  path={item.path}
                  revision={item.hash}
                  label={item.sourceName}
                />
                <label className="similarity-choice">
                  <input
                    type="checkbox"
                    aria-label={"移入回收站 " + item.sourceName}
                    checked={selected.has(item.id)}
                    disabled={disabled || blocked}
                    onChange={() => onToggle(item.id)}
                  />
                  <strong title={item.sourceName}>{item.sourceName}</strong>
                </label>
                <span>
                  {candidateLabel(item)} · {item.similarity}%
                </span>
                <span>
                  {item.width} × {item.height} ·{" "}
                  {formatStorageBytes(item.bytes)}
                </span>
                <span>
                  作者：{item.author || "未填写"} · 版本：
                  {item.version || "未填写"}
                </span>
                {reasons.length > 0 && (
                  <span className="similarity-protected">
                    保护：{reasons.join("、")}
                  </span>
                )}
                {last && (
                  <span className="similarity-protected">
                    保护：至少保留一份候选
                  </span>
                )}
                <div className="action-row">
                  {[0, 1].map((side) => (
                    <button
                      key={side}
                      className="button subtle"
                      onClick={() => {
                        const next = pair.map((value) => value?.id ?? "");
                        next[side] = item.id;
                        onCompare(next);
                      }}
                    >
                      {side === 0 ? "设为左图" : "设为右图"}
                    </button>
                  ))}
                </div>
              </article>
            );
          })}
        </div>
        <div className="similarity-comparison">
          {pair.map(
            (item, index) =>
              item && (
                <section key={index}>
                  <h4>
                    {index === 0 ? "对比左图" : "对比右图"} · {item.sourceName}
                  </h4>
                  <PanZoomImage
                    path={item.path}
                    revision={item.hash}
                    label={
                      (index === 0 ? "对比左图 " : "对比右图 ") +
                      item.sourceName
                    }
                  />
                </section>
              ),
          )}
        </div>
      </section>
    </div>
  );
}
