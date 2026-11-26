// 作品分组使用完整资料与来源身份；资源统计仅按文件 id，不按应用槽位合并。
import type { PublicationInfo } from "../ipc/generated/PublicationInfo";

export type PackagePublicationSource = {
  author: string;
  authorUrls: string[];
  artist: string;
  artistUrls: string[];
  sourceUrl: string;
  version: string;
};
export type PackagePublicationFile = {
  id: string;
  name: string;
  partId: string;
  selected: boolean;
};
export type PackagePublicationPartCount = {
  id: string;
  label: string;
  total: number;
  selected: number;
};
export type PackagePublicationGroup = {
  key: string;
  info: PublicationInfo;
  source: PackagePublicationSource;
  files: PackagePublicationFile[];
  total: number;
  selected: number;
  parts: PackagePublicationPartCount[];
};

const text = (value: unknown): string =>
  typeof value === "string" ? value : "";
const links = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];

/** 队列、包导出、库候选分别携带这三种形态；同一来源内的 publication/partId 必须成对读取。 */
export function packagePublication(row: any):
  | {
      info: PublicationInfo;
      source: PackagePublicationSource;
      partId: string;
    }
  | undefined {
  const provenance =
    row?.meta?.provenance ?? row?.provenance ?? row?.info?.provenance;
  const value = provenance?.publication;
  if (!value || typeof value !== "object" || Array.isArray(value)) return;
  const info: PublicationInfo = {
    ...value,
    title: text(value.title),
    description: text(value.description),
    readme: text(value.readme),
    parts: Array.isArray(value.parts)
      ? value.parts.map((part: any) => ({
          ...part,
          id: text(part?.id),
          title: text(part?.title),
          description: text(part?.description),
          parentId: text(part?.parentId),
        }))
      : [],
    images: Array.isArray(value.images) ? value.images : [],
  };
  return {
    info,
    source: {
      author: text(provenance.author),
      authorUrls: links(provenance.authorUrls),
      artist: text(provenance.artist),
      artistUrls: links(provenance.artistUrls),
      sourceUrl: text(provenance.sourceUrl),
      version: text(provenance.version),
    },
    partId: text(provenance.partId),
  };
}

// 对象字段顺序不构成作品差异；树与附图的数组顺序属于资料的一部分，必须保留。
function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, item]) => [key, stableValue(item)]),
    );
  return value;
}

export function packagePublicationPartLabel(
  info: PublicationInfo,
  partId: string,
): string {
  if (!partId) return "主包（未指定子包）";
  const parts = new Map(info.parts.map((part) => [part.id, part]));
  if (!parts.has(partId)) return "未知子包（" + partId + "）";
  const path: string[] = [];
  const visited = new Set<string>();
  let cursor = partId;
  while (cursor && !visited.has(cursor)) {
    visited.add(cursor);
    const part = parts.get(cursor);
    if (!part) {
      path.unshift("未知上级（" + cursor + "）");
      cursor = "";
      break;
    }
    path.unshift(part.title || part.id);
    cursor = part.parentId;
  }
  if (cursor && visited.has(cursor)) path.unshift("循环归属");
  return "主包 / " + path.join(" / ");
}

export function packagePublicationGroups(
  rows: any[],
  selected: ReadonlySet<string>,
): PackagePublicationGroup[] {
  const groups = new Map<string, PackagePublicationGroup>();
  const seen = new Set<string>();
  for (const row of rows) {
    const publication = packagePublication(row);
    if (!publication || row.id == null) continue;
    const id = String(row.id);
    if (seen.has(id)) continue;
    seen.add(id);
    const { info, source, partId } = publication;
    const key = JSON.stringify(stableValue({ info, source }));
    let group = groups.get(key);
    if (!group) {
      group = {
        key,
        info,
        source,
        files: [],
        total: 0,
        selected: 0,
        parts: [],
      };
      groups.set(key, group);
    }
    group.files.push({
      id,
      partId,
      selected: selected.has(id),
      name:
        row.meta?.sourceName ||
        row.sourceName ||
        row.path ||
        row.meta?.canonical ||
        row.canonical ||
        id,
    });
  }
  for (const group of groups.values()) {
    group.total = group.files.length;
    group.selected = group.files.filter((file) => file.selected).length;
    const partIds = new Set([
      "",
      ...group.info.parts.map((part) => part.id),
      ...group.files.map((file) => file.partId),
    ]);
    group.parts = [...partIds].map((id) => {
      const files = group.files.filter((file) => file.partId === id);
      return {
        id,
        label: packagePublicationPartLabel(group.info, id),
        total: files.length,
        selected: files.filter((file) => file.selected).length,
      };
    });
  }
  return [...groups.values()];
}
