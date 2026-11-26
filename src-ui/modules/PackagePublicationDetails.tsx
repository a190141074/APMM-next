// 包级资料只读取当前选择；预检、会话版本与游戏应用行为仍由导入流程负责。
import { useState } from "react";
import { PublicationDetails } from "../shared/PublicationDetails";
import {
  packagePublicationGroups,
  packagePublicationPartLabel,
  type PackagePublicationGroup,
} from "../core/domain/packagePublications";
import "../candidate-publication.css";

function PublicationGroup({ group }: { group: PackagePublicationGroup }) {
  const [partId, setPartId] = useState("");
  const { source } = group;
  const showPart = (id: string) => setPartId(id);
  return (
    <details className="package-publication-panel" open>
      <summary>
        <strong>{group.info.title || "未命名作品"}</strong>
        {" · 已选 "}
        {group.selected}
        {" / 全组 "}
        {group.total}
        {" 个资源"}
      </summary>
      <dl className="package-publication-credits">
        <dt>作者</dt>
        <dd>{source.author || "未提供"}</dd>
        {!!source.authorUrls.length && (
          <>
            <dt>作者出处</dt>
            <dd>
              <ul>
                {source.authorUrls.map((url, i) => (
                  <li key={i}>{url}</li>
                ))}
              </ul>
            </dd>
          </>
        )}
        <dt>画师</dt>
        <dd>{source.artist || "未提供"}</dd>
        {!!source.artistUrls.length && (
          <>
            <dt>画师出处</dt>
            <dd>
              <ul>
                {source.artistUrls.map((url, i) => (
                  <li key={i}>{url}</li>
                ))}
              </ul>
            </dd>
          </>
        )}
        <dt>作品来源</dt>
        <dd>{source.sourceUrl || "未提供"}</dd>
        <dt>版本</dt>
        <dd>{source.version || "未提供"}</dd>
      </dl>
      <p>
        资料覆盖本组全部文件，未选文件仍保留说明。以下数量按文件身份统计，子包数量仅含直接归属的资源。
      </p>
      <ul className="package-publication-counts" aria-label="子包选择统计">
        {group.parts.map((part) => (
          <li key={part.id} data-publication-part-id={part.id}>
            <span>
              {part.label}
              {part.id && <small>（{part.id}）</small>}
            </span>
            <span>
              已选 {part.selected} / 共 {part.total} 个资源
            </span>
            <button
              type="button"
              className="text-button"
              aria-pressed={partId === part.id}
              onClick={() => showPart(part.id)}
            >
              {part.id ? "查看此子包说明" : "查看主包与完整结构"}
            </button>
          </li>
        ))}
      </ul>
      <PublicationDetails info={group.info} partId={partId || undefined} />
      <details className="package-publication-files">
        <summary>
          文件与子包归属（已选 {group.selected} / 全组 {group.total}）
        </summary>
        <ul>
          {group.files.map((file) => (
            <li key={file.id} data-publication-file-id={file.id}>
              <strong>{file.name}</strong>
              <span>
                {file.selected ? "已选" : "未选"} ·{" "}
                {packagePublicationPartLabel(group.info, file.partId)}
              </span>
              <small>
                文件身份：{file.id} · 子包编号：{file.partId || "主包"}
              </small>
              <button
                type="button"
                className="text-button"
                onClick={() => showPart(file.partId)}
              >
                查看归属说明
              </button>
            </li>
          ))}
        </ul>
      </details>
    </details>
  );
}

export function PackagePublicationDetails({
  rows,
  selected,
}: {
  rows: any[];
  selected: Set<string>;
}) {
  const groups = packagePublicationGroups(rows, selected);
  if (!groups.length) return null;
  return (
    <section
      className="package-publications package-publication-details"
      aria-label="包级作品资料"
    >
      <h3>作品资料与子包</h3>
      {groups.map((group) => (
        <PublicationGroup key={group.key} group={group} />
      ))}
    </section>
  );
}
