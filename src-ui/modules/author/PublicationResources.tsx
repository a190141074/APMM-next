// 直接归属计数不含后代资源；未知标识单独保留，避免预览掩盖失效映射。
import type { PublicationPart } from "../../core/ipc/generated/PublicationPart";
import { bytes } from "../../core/domain/resources";
import "../../shared/publication.css";

type Resource = {
  partId: string;
  sourceName: string;
  canonical: string;
  bytes: number;
  name?: string;
  id?: string;
  resource?: { resourceName: string } | null;
};
export function PublicationResources({
  parts,
  files,
}: {
  parts: PublicationPart[];
  files: Resource[];
}) {
  const path = (id: string) => {
    const names: string[] = [];
    const seen = new Set<string>();
    let part = parts.find((p) => p.id === id);
    while (part && !seen.has(part.id)) {
      seen.add(part.id);
      names.unshift(part.title || part.id);
      part = parts.find((p) => p.id === part?.parentId);
    }
    return ["主包", ...names].join(" / ");
  };
  const groups = [
    { id: "", title: "主包" },
    ...parts.map((part) => ({ id: part.id, title: path(part.id) })),
  ];
  for (const file of files)
    if (file.partId && !groups.some((group) => group.id === file.partId))
      groups.push({ id: file.partId, title: "未匹配子包：" + file.partId });
  return (
    <section className="publication-resources" aria-label="子包资源归属">
      <h3>资源归属</h3>
      <p className="muted">各项数量为直接归属资源，不含下级子包。</p>
      {groups.map((group) => {
        const owned = files.filter((file) => (file.partId || "") === group.id);
        return (
          <details key={group.id}>
            <summary>
              {group.title} · {owned.length} 个资源
            </summary>
            {owned.length ? (
              owned.map((file, index) => (
                <div className="credit-row" key={file.id || file.name || index}>
                  <span>{file.sourceName || file.name}</span>
                  <small>
                    {file.resource?.resourceName ||
                      file.canonical ||
                      "尚未分类"}{" "}
                    · {bytes(file.bytes)}
                  </small>
                </div>
              ))
            ) : (
              <p className="muted">暂无直接归属资源</p>
            )}
          </details>
        );
      })}
    </section>
  );
}
