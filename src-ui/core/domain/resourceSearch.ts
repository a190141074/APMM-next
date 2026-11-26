// 预整理资源搜索字段，并在资源数组版本内缓存完整评分结果。
import type { ResourceRecord } from "../ipc/generated/ResourceRecord";
import { ResourceSearchCache } from "./resourceSearchCache";
export type SearchMode = "smart" | "id";
type NameToken = { chars: string[]; length: number; chinese: boolean };
type SearchDocument = {
  identity: string;
  smart: string;
  tokens: NameToken[];
  tokenKey: string;
};
type SearchWord = {
  text: string;
  chars: string[];
  threshold: number;
  distances: Map<string, number>;
};
const documents = new WeakMap<ResourceRecord, SearchDocument>();

function documentFor(row: ResourceRecord) {
  let value = documents.get(row);
  if (value) return value;
  const identity =
    row.key +
    " " +
    row.entityId +
    " " +
    row.canonical +
    " " +
    row.fullName +
    " " +
    row.files.map((f) => f.sourceName + " " + f.hash).join(" ");
  const smart =
    identity +
    " " +
    row.entityName +
    " " +
    (row.aliases || []).join(" ") +
    " " +
    row.resourceLabel +
    " " +
    row.sectionLabel +
    " " +
    row.variantLabel;
  const names = [
    row.entityName,
    ...(row.aliases || []),
    ...row.files.map((f) => f.sourceName),
  ].filter((s) => s && s !== row.entityId && !s.startsWith(row.canonical));
  const tokenTexts = [
    ...new Set(
      names.flatMap((s) =>
        s
          .toLowerCase()
          .split(/[\s_.\-:/\\]+/)
          .filter(Boolean),
      ),
    ),
  ].filter((token) => !/^\d+$/.test(token));
  const tokens = tokenTexts.map((token) => ({
    chars: [...token],
    length: token.length,
    chinese: /[\u3400-\u9fff]/.test(token),
  }));
  value = {
    identity: identity.toLowerCase(),
    smart: smart.toLowerCase(),
    tokens,
    tokenKey: JSON.stringify(tokenTexts),
  };
  documents.set(row, value);
  return value;
}
export function searchText(row: ResourceRecord, mode: SearchMode) {
  const doc = documentFor(row);
  return mode === "id" ? doc.identity : doc.smart;
}
function parseQuery(query: string, mode: SearchMode) {
  const normalized = query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .join(" ");
  const words = normalized
    ? normalized.split(" ").map((text) => {
        const chars = [...text];
        return {
          text,
          chars,
          threshold: chars.length > 5 ? 2 : 1,
          distances: new Map<string, number>(),
        };
      })
    : [];
  const fuzzy =
    mode !== "id" &&
    !words.some(
      ({ text, chars }) =>
        chars.length < 2 ||
        /^\d+$/.test(text) ||
        /^[0-9a-f]{8,}$/i.test(text) ||
        /[_:/\\]/.test(text),
    );
  return { normalized, words, fuzzy };
}
// 名称距离按 Unicode 字符计算；稳定身份仅作直接匹配与同分排序。
function distance(
  left: string[],
  right: string[],
  limit = Infinity,
  start = 0,
  size = right.length,
) {
  if (Math.abs(left.length - size) > limit) return limit + 1;
  let previous = Array.from({ length: size + 1 }, (_, i) => i);
  for (let i = 0; i < left.length; i++) {
    const next = [i + 1];
    let minimum = next[0];
    for (let j = 0; j < size; j++) {
      const score = Math.min(
        next[j] + 1,
        previous[j + 1] + 1,
        previous[j] + (left[i] === right[start + j] ? 0 : 1),
      );
      next.push(score);
      minimum = Math.min(minimum, score);
    }
    if (minimum > limit) return limit + 1;
    previous = next;
  }
  return previous[size];
}
export function editDistance(a: string, b: string) {
  return distance([...a], [...b]);
}
function wordDistance(word: SearchWord, doc: SearchDocument) {
  const cached = word.distances.get(doc.tokenKey);
  if (cached !== undefined) return cached;
  let best = word.threshold + 1;
  for (const token of doc.tokens) {
    if (token.chinese) {
      for (
        let size = Math.max(2, word.chars.length - word.threshold);
        size <= word.chars.length + word.threshold;
        size++
      ) {
        for (let i = 0; i + size <= token.chars.length; i++)
          best = Math.min(
            best,
            distance(word.chars, token.chars, word.threshold, i, size),
          );
      }
    } else if (Math.abs(token.length - word.chars.length) <= word.threshold) {
      // 保留既有非中文词元的 UTF-16 长度筛选规则，避免顺手改变匹配范围。
      best = Math.min(best, distance(word.chars, token.chars, word.threshold));
    }
    if (best === 0) break;
  }
  // 同一实体的多个部位常共享名称，只在本次查询内复用距离，身份仍逐行直接匹配。
  word.distances.set(doc.tokenKey, best);
  return best;
}
function scoreDocument(
  row: ResourceRecord,
  query: ReturnType<typeof parseQuery>,
  mode: SearchMode,
) {
  const doc = documentFor(row),
    text = mode === "id" ? doc.identity : doc.smart;
  if (query.words.every((word) => text.includes(word.text))) return 0;
  if (!query.fuzzy) return null;
  let score = 0;
  for (const word of query.words) {
    if (text.includes(word.text)) continue;
    const best = wordDistance(word, doc);
    if (best > word.threshold) return null;
    score += best;
  }
  return score || 1;
}
export function searchScore(
  row: ResourceRecord,
  query: string,
  mode: SearchMode = "smart",
): number | null {
  return scoreDocument(row, parseQuery(query, mode), mode);
}
export function matchesSearch(
  row: ResourceRecord,
  query: string,
  mode: SearchMode = "smart",
) {
  return searchScore(row, query, mode) !== null;
}

// WorkspaceDelta 和完整快照都以新数组发布变更；未变化资源对象可共享预处理。
// WeakMap 将数组身份视作派生数据版本，旧版本无人引用后可整体回收，不靠 TTL 猜失效。
const versions = new WeakMap<ResourceRecord[], ResourceSearchCache>();
export function rankScopedSearch(
  rows: ResourceRecord[],
  query: string,
  mode: SearchMode,
  scope = "",
  accepts: (row: ResourceRecord) => boolean = () => true,
) {
  const parsed = parseQuery(query, mode);
  let cache = versions.get(rows);
  if (!cache) {
    cache = new ResourceSearchCache();
    versions.set(rows, cache);
  }
  // 超长用户输入可以搜索，但不保留任意大小的缓存键。
  const key =
    parsed.normalized.length <= 256
      ? JSON.stringify([mode, scope, parsed.normalized])
      : null;
  let result = key === null ? undefined : cache.get(key);
  if (!result) {
    result = [];
    rows.forEach((row, index) => {
      if (!accepts(row)) return;
      const score = parsed.words.length ? scoreDocument(row, parsed, mode) : 0;
      if (score !== null) result!.push({ index, score });
    });
    if (parsed.words.length)
      result.sort(
        (a, b) =>
          a.score - b.score ||
          (rows[a.index].key < rows[b.index].key
            ? -1
            : rows[a.index].key > rows[b.index].key
              ? 1
              : 0),
      );
    if (key !== null) cache.set(key, result);
  }
  return result.map(({ index, score }) => ({ row: rows[index], score }));
}
export function rankSearch(
  rows: ResourceRecord[],
  query: string,
  mode: SearchMode = "smart",
) {
  return rankScopedSearch(rows, query, mode);
}
