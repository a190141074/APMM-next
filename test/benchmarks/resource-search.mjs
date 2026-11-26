import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL, fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { performance } from "node:perf_hooks";
import crypto from "node:crypto";

// 基准读取实际目录，合成候选压力单独标记；不访问或修改玩家资源库。
const root = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(path.join(root, "package.json"));
const viteRequire = createRequire(require.resolve("vite/package.json"));
const { build } = viteRequire("esbuild");
const args = process.argv.slice(2);
const option = (name, fallback) =>
  args.includes(name) ? args[args.indexOf(name) + 1] : fallback;
const work = process.env.APMM_WORK_DIR;
if (!work) throw new Error("先设置源码外 APMM_WORK_DIR");
const source = path.resolve(
  option("--source", path.join(root, "src-ui/core/domain/resources.ts")),
);
const compare = option("--compare");
const output = path.resolve(
  option("--out", path.join(work, "reports/search-benchmark.json")),
);
await fs.mkdir(path.dirname(output), { recursive: true });
const bundle = path.join(work, "temp", path.basename(output, ".json") + ".mjs");
await fs.mkdir(path.dirname(bundle), { recursive: true });
const built = await build({
  absWorkingDir: root,
  metafile: true,
  entryPoints: [source],
  outfile: bundle,
  bundle: true,
  platform: "node",
  format: "esm",
});
const api = await import(pathToFileURL(bundle).href + "?" + Date.now());
const catalog = JSON.parse(
  await fs.readFile(path.join(root, "config/resources.json"), "utf8"),
);
const stress = Array.from({ length: 3 }, (_, copy) =>
  catalog.map((row) => ({
    ...row,
    key: row.key + "#stress" + copy,
    entityId: row.entityId + "#stress" + copy,
    groupKey: row.groupKey + "#stress" + copy,
    files: Array.from({ length: 2 }, (_, i) => ({
      sourceName: i ? "summer-outfit.png" : "玩家候选.png",
      hash: "0123456789abcdef" + copy + i,
    })),
  })),
).flat();
const cases = [
  ["empty", "", "smart"],
  ["chinese", "帕露南", "smart"],
  ["alias", "老板娘", "smart"],
  ["english", "Parunan", "smart"],
  ["typo", "Parunam", "smart"],
  ["chinese-typo", "帕露楠", "smart"],
  ["multi-word", "Parunan card", "smart"],
  ["identity", "UT_Hero_Card_101", "id"],
  ["hash", "0123456789abcdef", "id"],
  ["candidate-typo", "sumer", "smart"],
  ["no-match", "不存在的搜索目标xyz", "smart"],
  ["unicode", "𠮷🌙", "smart"],
];
const digest = (value) =>
  crypto.createHash("sha256").update(JSON.stringify(value)).digest("hex");
const percentile = (samples, p) =>
  [...samples].sort((a, b) => a - b)[
    Math.min(samples.length - 1, Math.floor(samples.length * p))
  ];
const measure = (fn, count = 9) => {
  const times = [];
  let value;
  for (let i = 0; i < count; i++) {
    const start = performance.now();
    value = fn();
    times.push(performance.now() - start);
  }
  return {
    value,
    p50: percentile(times, 0.5),
    p95: percentile(times, 0.95),
    samples: times,
  };
};
const datasets = [];
for (const [name, rows] of [
  ["catalog", catalog],
  ["synthetic-3x-2-candidates", stress],
]) {
  global.gc?.();
  const memoryBefore = process.memoryUsage().heapUsed;
  const first = measure(() => api.rankSearch(rows, "Parunam", "smart"), 1);
  const queries = [];
  for (const [id, query, mode] of cases) {
    const globalResult = measure(() => api.rankSearch(rows, query, mode));
    // 换一个数组身份模拟新数据版本：资源对象不变，可复用预处理，但不能复用查询结果。
    const uncached = measure(() => api.rankSearch([...rows], query, mode), 5);
    const page = measure(
      () => ({
        rows: api
          .filterResources(rows, "heroes", query, "all", "", mode)
          .map((r) => r.key),
        groups: api
          .filterResourceGroups(rows, "heroes", query, "all", "", mode)
          .map((g) => [g.key, g.resources.map((r) => r.key)]),
      }),
      5,
    );
    const results = globalResult.value.map(({ row, score }) => [
      row.key,
      score,
    ]);
    queries.push({
      id,
      query,
      mode,
      matches: results.length,
      resultSha256: digest(results),
      pageSha256: digest(page.value),
      globalMs: { p50: globalResult.p50, p95: globalResult.p95 },
      uncachedMs: { p50: uncached.p50, p95: uncached.p95 },
      pageMs: { p50: page.p50, p95: page.p95 },
    });
  }
  global.gc?.();
  datasets.push({
    name,
    resources: rows.length,
    candidates: rows.reduce((n, r) => n + r.files.length, 0),
    firstTypoMs: first.p50,
    retainedHeapDeltaBytes: process.memoryUsage().heapUsed - memoryBefore,
    queries,
  });
  console.log(
    JSON.stringify({
      dataset: name,
      firstTypoMs: first.p50,
      maxQueryP95: Math.max(...queries.map((q) => q.uncachedMs.p95)),
    }),
  );
}
const inputPaths = [
  ...new Set([
    ...Object.keys(built.metafile.inputs).map((input) =>
      path.resolve(root, input),
    ),
    path.join(root, "config/resources.json"),
    fileURLToPath(import.meta.url),
  ]),
].sort();
const inputSha256 = await Promise.all(
  inputPaths.map(async (input) => ({
    path: input,
    sha256: crypto
      .createHash("sha256")
      .update(await fs.readFile(input))
      .digest("hex"),
  })),
);
const report = {
  at: new Date().toISOString(),
  node: process.version,
  source,
  sourceSha256: crypto
    .createHash("sha256")
    .update(await fs.readFile(source))
    .digest("hex"),
  inputSha256,
  sampleCounts: { firstTypo: 1, global: 9, uncached: 5, page: 5 },
  notes: [
    "Node CPU 基准，不代表 WebView 帧时间或玩家实际 Mod 库",
    "冷首查包含首次预处理；新数组查询不复用结果；热查询可命中缓存",
    "heap 为强制GC后的近似驻留差，包含基准结果，不是精确索引内存",
    "首次1次、热查询9次、新数组5次、页面5次；小样本p95不是稳定尾延迟",
  ],
  datasets,
};
if (compare) {
  const baselinePath = path.resolve(compare);
  const baseline = JSON.parse(await fs.readFile(baselinePath, "utf8"));
  const entries = (data) =>
    new Map(
      data.datasets.flatMap((dataset) =>
        dataset.queries.map((query) => [
          JSON.stringify([dataset.name, query.id]),
          { dataset, query },
        ]),
      ),
    );
  const before = entries(baseline);
  const after = entries(report);
  const mismatches = [];
  for (const key of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(key);
    const b = after.get(key);
    const fields = ["query", "mode", "matches", "resultSha256", "pageSha256"];
    const equal =
      a &&
      b &&
      a.dataset.resources === b.dataset.resources &&
      a.dataset.candidates === b.dataset.candidates &&
      fields.every((field) => a.query[field] === b.query[field]);
    if (!equal) mismatches.push(JSON.parse(key));
  }
  report.comparison = {
    baseline: baselinePath,
    cases: after.size,
    matched: mismatches.length === 0,
    mismatches,
  };
  if (mismatches.length) process.exitCode = 1;
}
await fs.writeFile(output, JSON.stringify(report, null, 2) + "\n");
console.log(output);
