// 作者资源树将槽位身份与物理路径分开，同一 Vault 图片在多个槽位引用时仍可独立选择。
import { labels, type Route } from "../../core/domain/resources";
import type { ResourceRecord } from "../../core/ipc/generated/ResourceRecord";

/** 叶项身份只来自完整资源键和内容哈希；提交继续携带物理路径与明确 canonical。 */
export function authorLibraryItems(resources: ResourceRecord[]) {
  return resources.flatMap((resource) =>
    resource.files.map((file) => ({
      id: JSON.stringify([resource.key, file.hash]),
      path: [
        {
          key: resource.category,
          label: labels[resource.category as Route] || resource.category,
        },
        { key: resource.entityId, label: resource.entityName },
        {
          key: resource.section,
          label: resource.sectionLabel || resource.section,
        },
        {
          key: resource.canonical,
          label: resource.resourceLabel || resource.canonical,
        },
      ],
      label: file.sourceName,
      description: file.hash.slice(0, 12),
      value: {
        path: file.path,
        canonical: resource.canonical,
        sourceName: file.sourceName,
      },
    })),
  );
}
