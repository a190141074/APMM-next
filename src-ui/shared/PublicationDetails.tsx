// 发布说明只按纯文本展示；图片读取按摘要隔离，过期请求不会覆盖新资料。
import { useEffect, useState, type ReactNode } from "react";
import type { PublicationInfo } from "../core/ipc/generated/PublicationInfo";
import type { PublicationImage } from "../core/ipc/generated/PublicationImage";
import { publicationService } from "../core/services/publication";
import "./publication.css";

function PublicationImageView({
  image,
  index,
}: {
  image: PublicationImage;
  index: number;
}) {
  const [loaded, setLoaded] = useState({ hash: "", url: "", failed: false });
  useEffect(() => {
    let active = true;
    void publicationService.image(image.sha256).then(
      (url) => {
        if (active) setLoaded({ hash: image.sha256, url, failed: false });
      },
      () => {
        if (active) setLoaded({ hash: image.sha256, url: "", failed: true });
      },
    );
    return () => {
      active = false;
    };
  }, [image.sha256]);
  return loaded.hash === image.sha256 && loaded.url && !loaded.failed ? (
    <img
      loading="lazy"
      src={loaded.url}
      alt={index === 0 ? "发布封面" : `发布附图 ${index}`}
      onError={() => setLoaded({ hash: image.sha256, url: "", failed: true })}
    />
  ) : (
    <span role="status">
      {loaded.hash === image.sha256 && loaded.failed
        ? "图片暂不可用"
        : "图片载入中…"}
    </span>
  );
}

export function PublicationDetails({
  info,
  partId,
  renderImage,
}: {
  info: PublicationInfo;
  partId?: string;
  renderImage?: (image: PublicationImage, index: number) => ReactNode;
}) {
  const parts = info.parts || [];
  const selected = partId
    ? parts.find((part) => part.id === partId)
    : undefined;
  const ancestors: string[] = [];
  const seen = new Set<string>();
  let cursor = selected;
  while (cursor && !seen.has(cursor.id)) {
    seen.add(cursor.id);
    ancestors.unshift(cursor.title || cursor.id);
    cursor = parts.find((part) => part.id === cursor?.parentId);
  }
  const tree = (parentId: string | null, visited: Set<string>): ReactNode => {
    const children = parts.filter(
      (part) => (part.parentId || null) === parentId && !visited.has(part.id),
    );
    if (!children.length) return null;
    return (
      <ul className="publication-tree">
        {children.map((part) => (
          <li key={part.id}>
            <strong>{part.title || part.id}</strong>
            {part.description && (
              <p className="publication-text">{part.description}</p>
            )}
            {tree(part.id, new Set([...visited, part.id]))}
          </li>
        ))}
      </ul>
    );
  };
  return (
    <section className="publication-details" aria-label="发布资料">
      <h3>{info.title || "发布资料"}</h3>
      {info.description && (
        <p className="publication-text">{info.description}</p>
      )}
      {info.readme && (
        <section>
          <h4>使用说明</h4>
          <p className="publication-text">{info.readme}</p>
        </section>
      )}
      {partId && !selected && <p role="status">未找到子包：{partId}</p>}
      {selected ? (
        <section aria-label="当前子包">
          <h4>主包 / {ancestors.join(" / ")}</h4>
          {selected.description && (
            <p className="publication-text">{selected.description}</p>
          )}
          {tree(selected.id, new Set([selected.id]))}
        </section>
      ) : (
        !!parts.length && (
          <section>
            <h4>子包结构</h4>
            {tree(null, new Set())}
          </section>
        )
      )}
      {!!info.images?.length && (
        <div className="publication-images">
          {info.images.map((image, index) => (
            <div key={image.sha256 + ":" + index}>
              {renderImage ? (
                renderImage(image, index)
              ) : (
                <PublicationImageView image={image} index={index} />
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
