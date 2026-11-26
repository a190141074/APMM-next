// 只保存当前资源版本内的行下标与评分，不复制资源或另建持久状态。
export type ScoredResourceIndex = { index: number; score: number };
export class ResourceSearchCache {
  private readonly entries = new Map<string, ScoredResourceIndex[]>();
  private results = 0;
  constructor(
    readonly maxEntries = 64,
    readonly maxResults = 16_384,
  ) {}
  get size() {
    return this.entries.size;
  }
  get resultCount() {
    return this.results;
  }
  get(key: string) {
    const value = this.entries.get(key);
    if (value) {
      this.entries.delete(key);
      this.entries.set(key, value);
    }
    return value;
  }
  set(key: string, value: ScoredResourceIndex[]) {
    const previous = this.entries.get(key);
    if (previous) {
      this.results -= previous.length;
      this.entries.delete(key);
    }
    // 宽泛结果不挤占全部缓存；空结果也受条目数上限约束。
    if (value.length > this.maxResults || this.maxEntries < 1) return;
    while (
      this.entries.size >= this.maxEntries ||
      this.results + value.length > this.maxResults
    ) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.results -= this.entries.get(oldest)!.length;
      this.entries.delete(oldest);
    }
    this.entries.set(key, value);
    this.results += value.length;
  }
}
