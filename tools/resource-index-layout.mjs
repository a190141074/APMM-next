// Modified by OpenAI - 2026-12-10。
// 从同批次布局与内容索引建立公共来源引用；不猜应用槽位，也不把切片摘要当作原图集摘要。
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const hash = (raw) => crypto.createHash("sha256").update(raw).digest("hex");
const read = (name) => fs.readFileSync(name);
const json = (name) => JSON.parse(read(name));
function controlled(root, relative) {
  if (typeof relative !== "string" || relative.includes("\\") || relative.includes(":")) throw Error("来源文件引用无效");
  const file = path.resolve(root, relative);
  if (!file.startsWith(path.resolve(root) + path.sep)) throw Error("来源文件引用越界");
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink()) throw Error("来源必须是普通文件");
  if (!fs.realpathSync(file).startsWith(fs.realpathSync(root) + path.sep)) throw Error("来源文件经过链接越界");
  return file;
}

/** 只导出显式选择且同一来源批次能验证的节点；原图集仅保留原始记录的事实。 */
export function projectLayout(payload, sceneFile, nodeIds) {
  if (new Set(nodeIds).size !== nodeIds.length) throw Error("选择的布局节点重复");
  const sceneRaw = read(controlled(payload, sceneFile));
  const scene = JSON.parse(sceneRaw);
  const inventory = json(path.join(payload, "preview-index.json"));
  const revision = hash(sceneRaw);
  if (!scene.id || !Array.isArray(scene.nodes) || !inventory.resources?.[scene.id]) throw Error("布局与内容索引没有同批次身份");
  const sources = [], relations = [], spriteRegions = [], nodes = [], evidence = [];
  const atlasIds = new Set();
  for (const nodeId of nodeIds) {
    const node = scene.nodes.find((row) => row.id === nodeId);
    const reference = node?.image?.resource;
    const meta = scene.resources?.[reference];
    const stored = inventory.resources[scene.id][reference];
    if (!reference || !meta || !stored || stored.logicalPath !== meta.path) throw Error(`节点缺少同批次图片引用：${nodeId}`);
    const raw = read(controlled(payload, stored.path));
    if (raw.length !== stored.bytes || hash(raw) !== stored.sha256) throw Error(`节点切片库存摘要不一致：${nodeId}`);
    if (raw.length < 24 || !raw.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) throw Error("节点切片不是 PNG");
    const width = raw.readUInt32BE(16), height = raw.readUInt32BE(20);
    if (width !== meta.width || height !== meta.height) throw Error("节点切片尺寸与布局记录不一致");
    const id = `scene-sprite:${scene.id}:${reference}`;
    sources.push({ id, snapshot: revision, kind: "fgui-extracted-sprite", sha256: stored.sha256, bytes: stored.bytes, width, height, fguiReference: reference, coverage: "partial", sourceStatus: "recorded", reviewStatus: "needs-review" });
    nodes.push({ id: node.id, sourceReference: id, sourceRevision: revision, sourceSha256: stored.sha256 });
    evidence.push({ nodeId, sourceId: id, sha256: stored.sha256, bytes: raw.length, width, height, originalAtlasRehashed: false });
    if (meta.atlas_resource && meta.atlas_size && meta.rect) {
      const atlasId = `scene-atlas:${scene.id}:${meta.atlas_resource}`;
      if (!atlasIds.has(atlasId)) {
        atlasIds.add(atlasId);
        sources.push({ id: atlasId, snapshot: revision, kind: "fgui-atlas-recorded", width: meta.atlas_size[0], height: meta.atlas_size[1], coverage: "partial", sourceStatus: "recorded-not-rehashed", reviewStatus: "needs-review" });
      }
      const regionId = `scene-region:${scene.id}:${reference}`;
      spriteRegions.push({ id: regionId, atlasKey: atlasId, sourceRevision: revision, rect: meta.rect, originalSize: meta.original_size, offset: meta.offset, rotated: meta.rotated, coverage: "partial", reviewStatus: "needs-review" });
      nodes.at(-1).spriteRegionId = regionId;
      relations.push({ from: id, to: atlasId, kind: "extracted-from-recorded-atlas" });
    }
  }
  return {
    professional: { sources, relations, spriteRegions, layouts: [{ id: scene.id, revision, nodes, coverage: "partial", sourceStatus: "recorded", reviewStatus: "needs-review", recordedGameVersion: scene.source?.game_version, recordedCatalogHash: scene.source?.catalog_hash }] },
    evidence: { schema: 1, sceneId: scene.id, sceneSha256: revision, records: evidence, coverage: "partial", sourceStatus: "recorded", reviewStatus: "needs-review", gameRuntimeVerified: false },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [payload, scene, output, ...nodeIds] = process.argv.slice(2);
  if (!payload || !scene || !output || !nodeIds.length) throw Error("用法：node tools/resource-index-layout.mjs <payload> <scene-relative> <new-output> <node-id...>");
  if (fs.existsSync(output)) throw Error("输出已存在，请选择新目录");
  const result = projectLayout(payload, scene, nodeIds);
  fs.mkdirSync(output, { recursive: true });
  for (const name of ["professional", "evidence"]) fs.writeFileSync(path.join(output, `${name}.json`), JSON.stringify(result[name], null, 2) + "\n");
  process.stdout.write(JSON.stringify(result.evidence) + "\n");
}
