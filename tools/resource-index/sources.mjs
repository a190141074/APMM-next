// Modified by OpenAI - 2026-12-10
// 只读核对来源回执和全部 PNG，拒绝越界、链接和核验后变化。
import fs from "node:fs";
import path from "node:path";
import { sha256 } from "./encoding.mjs";
const token = (value) =>
  typeof value === "string" && /^[A-Za-z0-9_-]{1,256}$/.test(value);
const digest = (value) =>
  typeof value === "string" && /^[a-fA-F0-9]{64}$/.test(value);
function sourceFile(root, relative) {
  if (
    typeof relative !== "string" ||
    relative.length > 512 ||
    relative.includes("\\") ||
    relative.includes(":")
  )
    throw new Error("来源路径无效");
  const segments = relative.split("/");
  if (segments.some((part) => !part || [".", ".."].includes(part)))
    throw new Error("来源路径越界");
  let candidate = root;
  for (const segment of segments) {
    candidate = path.join(candidate, segment);
    if (fs.lstatSync(candidate).isSymbolicLink())
      throw new Error("来源路径不能经过链接");
  }
  const canonical = fs.realpathSync(candidate),
    location = path.relative(root, canonical);
  if (
    location.startsWith("..") ||
    path.isAbsolute(location) ||
    !fs.statSync(canonical).isFile()
  )
    throw new Error("来源路径越界或不是普通文件");
  return canonical;
}

/** 完整核对全部来源，过滤角色仅限制新增槽位，不能跳过范围外的输入核验。 */
export function readVerifiedSources(cacheDir, verificationPath) {
  const root = fs.realpathSync(cacheDir),
    raw = fs.readFileSync(path.join(root, "manifest.json"));
  const manifest = JSON.parse(raw),
    reportRaw = fs.readFileSync(verificationPath),
    report = JSON.parse(reportRaw);
  const sourceDigest = sha256(raw);
  if (
    report.manifestSha256 !== sourceDigest ||
    report.failedEntries !== 0 ||
    report.verifiedEntries !== manifest.entries?.length ||
    report.entries?.length !== manifest.entries?.length
  )
    throw new Error("来源核验回执不匹配当前清单");
  const verified = new Map(report.entries.map((row) => [row.key, row]));
  if (verified.size !== report.entries.length)
    throw new Error("核验回执存在重复来源");
  const keys = new Set(),
    paths = new Set();
  for (const row of manifest.entries) {
    if (
      !token(row.key) ||
      keys.has(row.key) ||
      paths.has(row.path?.toLowerCase())
    )
      throw new Error("来源键或路径无效、重复");
    if (
      !digest(row.sha256) ||
      !Number.isSafeInteger(row.bytes) ||
      row.bytes < 33 ||
      row.bytes > 128 * 1024 * 1024
    )
      throw new Error("来源大小或摘要无效");
    const previous = verified.get(row.key);
    if (
      previous?.status !== "verified" ||
      ["path", "sha256", "bytes", "width", "height"].some(
        (field) => previous[field] !== row[field],
      )
    )
      throw new Error("来源条目与核验回执不一致");
    const file = sourceFile(root, row.path),
      before = fs.statSync(file, { bigint: true }),
      bytes = fs.readFileSync(file),
      after = fs.statSync(file, { bigint: true });
    if (
      before.size !== after.size ||
      before.mtimeNs !== after.mtimeNs ||
      bytes.length !== row.bytes ||
      sha256(bytes) !== row.sha256.toLowerCase()
    )
      throw new Error(`来源大小或摘要在生成时不匹配：${row.key}`);
    if (
      !bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")) ||
      bytes.readUInt32BE(8) !== 13 ||
      bytes.subarray(12, 16).toString() !== "IHDR" ||
      bytes.readUInt32BE(16) !== row.width ||
      bytes.readUInt32BE(20) !== row.height
    )
      throw new Error(`来源 PNG 头或尺寸不匹配：${row.key}`);
    keys.add(row.key);
    paths.add(row.path.toLowerCase());
  }
  return {
    entries: manifest.entries,
    sourceDigest,
    reportDigest: sha256(reportRaw),
    report,
    manifest,
  };
}
