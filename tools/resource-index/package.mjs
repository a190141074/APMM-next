// Modified by OpenAI - 2026-12-10
// 索引包只包含三个固定文件，使用明确提供且公钥匹配的 Ed25519 密钥签名。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createPrivateKey, createPublicKey, sign, verify } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  assertPublic,
  jsonBytes,
  sha256,
  validateCatalog,
} from "./catalog.mjs";

const owned = ["catalog.json", "index.json", "index.sig"];
const capabilities = [
  "catalog:1",
  "resource-relations:1",
  "sprite-regions:1",
  "layout-models:1",
];
const validRevision = (value) =>
  typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(value);
const validRange = (value) =>
  typeof value === "string" &&
  /^(?:[~^=]?\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?|>=\d+\.\d+\.\d+ <\d+\.\d+\.\d+)$/.test(
    value,
  );

function outside(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return (
    relative === ".." ||
    relative.startsWith(".." + path.sep) ||
    path.isAbsolute(relative)
  );
}

/** 创建全新的无图资料目录；证据文件独立存放，不进入签名包库存。 */
export function writePayload({
  catalog,
  evidence,
  revision,
  sequence,
  appRange,
  out,
  evidencePath,
}) {
  if (
    !validRevision(revision) ||
    !Number.isSafeInteger(sequence) ||
    sequence < 1 ||
    !validRange(appRange)
  )
    throw new Error("资料修订、顺序或程序兼容范围无效");
  validateCatalog(catalog);
  const payloadDir = path.resolve(out);
  if (fs.existsSync(payloadDir))
    throw new Error("资料输出目录已存在，拒绝覆盖");
  const evidenceFile = evidence
    ? path.resolve(
        evidencePath ||
          path.join(
            path.dirname(payloadDir),
            path.basename(payloadDir) + "-evidence.json",
          ),
      )
    : undefined;
  if (
    evidenceFile &&
    (!outside(payloadDir, evidenceFile) || fs.existsSync(evidenceFile))
  )
    throw new Error("资料证据输出已存在或进入包库存");
  if (evidence) assertPublic(evidence);
  const catalogRaw = jsonBytes(catalog);
  if (catalogRaw.length > 32 * 1024 * 1024)
    throw new Error("资料目录超过大小限制");
  const enabled = [
    "catalog:1",
    ...(catalog.relations?.length ? ["resource-relations:1"] : []),
    ...(catalog.spriteRegions?.length ? ["sprite-regions:1"] : []),
    ...(catalog.layouts?.length ? ["layout-models:1"] : []),
  ];
  const index = {
    schema: 1,
    revision,
    sequence,
    appRange,
    capabilities: enabled,
    files: [
      {
        path: "catalog.json",
        bytes: catalogRaw.length,
        sha256: sha256(catalogRaw),
      },
    ],
  };
  fs.mkdirSync(payloadDir, { recursive: true });
  fs.writeFileSync(path.join(payloadDir, "catalog.json"), catalogRaw, {
    flag: "wx",
  });
  fs.writeFileSync(path.join(payloadDir, "index.json"), jsonBytes(index), {
    flag: "wx",
  });
  if (evidenceFile) {
    fs.mkdirSync(path.dirname(evidenceFile), { recursive: true });
    fs.writeFileSync(
      evidenceFile,
      jsonBytes({
        ...evidence,
        revision,
        sequence,
        catalogSha256: index.files[0].sha256,
      }),
      { flag: "wx" },
    );
  }
  return { payloadDir, evidenceFile, index };
}

function inventory(payloadDir) {
  const directory = fs.lstatSync(payloadDir);
  if (!directory.isDirectory() || directory.isSymbolicLink())
    throw new Error("资料库存必须是普通目录");
  const entries = fs.readdirSync(payloadDir, { withFileTypes: true });
  if (
    entries.length < 2 ||
    entries.length > 3 ||
    entries.some(
      (row) =>
        !owned.includes(row.name) || !row.isFile() || row.isSymbolicLink(),
    )
  )
    throw new Error("资料包库存必须只包含三个固定普通文件");
  for (const required of ["catalog.json", "index.json"])
    if (!entries.some((row) => row.name === required))
      throw new Error("资料包库存缺少文件");
  const manifestRaw = fs.readFileSync(path.join(payloadDir, "index.json")),
    catalogRaw = fs.readFileSync(path.join(payloadDir, "catalog.json"));
  const index = JSON.parse(manifestRaw);
  if (
    Object.keys(index).some(
      (key) =>
        ![
          "schema",
          "revision",
          "sequence",
          "appRange",
          "capabilities",
          "files",
          "summary",
        ].includes(key),
    ) ||
    index.files?.some((row) =>
      Object.keys(row).some(
        (key) => !["path", "bytes", "sha256"].includes(key),
      ),
    )
  )
    throw new Error("资料包格式包含未知库存字段");
  if (
    manifestRaw.length > 1024 * 1024 ||
    catalogRaw.length > 32 * 1024 * 1024 ||
    index.schema !== 1 ||
    !validRevision(index.revision) ||
    !Number.isSafeInteger(index.sequence) ||
    index.sequence < 1 ||
    !validRange(index.appRange)
  )
    throw new Error("资料包格式或大小无效");
  if (
    !Array.isArray(index.capabilities) ||
    !index.capabilities.includes("catalog:1") ||
    index.capabilities.some((row) => !capabilities.includes(row)) ||
    new Set(index.capabilities).size !== index.capabilities.length
  )
    throw new Error("资料包声明未知或重复能力");
  if (
    index.files?.length !== 1 ||
    index.files[0].path !== "catalog.json" ||
    index.files[0].bytes !== catalogRaw.length ||
    index.files[0].sha256 !== sha256(catalogRaw)
  )
    throw new Error("资料包摘要或大小与库存不符");
  validateCatalog(JSON.parse(catalogRaw));
  return { manifestRaw, catalogRaw, index };
}

export function explicitKey(privateKeyFile, publicKey) {
  if (!privateKeyFile || !publicKey)
    throw new Error("签名必须显式提供私钥文件和预期公钥");
  if (!/^[a-fA-F0-9]{64}$/.test(publicKey))
    throw new Error("预期公钥必须为32字节十六进制");
  const metadata = fs.lstatSync(privateKeyFile);
  if (!metadata.isFile() || metadata.isSymbolicLink() || metadata.size > 4096)
    throw new Error("明确签名密钥必须为有界普通文件");
  let privateKey;
  try {
    privateKey = createPrivateKey(fs.readFileSync(privateKeyFile));
  } catch {
    throw new Error("明确签名密钥格式无效");
  }
  if (privateKey.asymmetricKeyType !== "ed25519")
    throw new Error("索引签名必须使用 Ed25519");
  const derived = createPublicKey(privateKey),
    actual = derived
      .export({ type: "spki", format: "der" })
      .subarray(-32)
      .toString("hex");
  if (actual !== publicKey.toLowerCase())
    throw new Error("私钥推导公钥与明确预期公钥不匹配");
  return { privateKey, derived, publicKey: actual };
}

function runPython(python, args) {
  const result = spawnSync(python, ["-X", "utf8", "-B", ...args], {
    encoding: "utf8",
    windowsHide: true,
    maxBuffer: 1024 * 1024,
  });
  if (result.error || result.status !== 0)
    throw new Error(
      "索引 ZIP 处理失败：" +
        (result.error?.message || result.stderr || result.stdout).trim(),
    );
  return result.stdout;
}

/** 签名覆盖清单原始字节，调用既有 archive.py 后再次读取 ZIP 核对固定库存与摘要。 */
export function signPayload({
  payloadDir,
  privateKeyFile,
  publicKey,
  outFile,
  python = process.env.APMM_TEST_PYTHON || "python",
}) {
  const output = path.resolve(outFile);
  if (!outside(path.resolve(payloadDir), output))
    throw new Error("ZIP 必须输出到资料库存之外的隔离目录");
  if (fs.existsSync(output)) throw new Error("索引 ZIP 已存在，拒绝覆盖");
  const key = explicitKey(privateKeyFile, publicKey),
    payload = inventory(payloadDir);
  const signature = sign(null, payload.manifestRaw, key.privateKey);
  if (!verify(null, payload.manifestRaw, key.derived, signature))
    throw new Error("新签名公钥核验失败");
  const signatureRaw = Buffer.from(signature.toString("hex") + "\n"),
    signatureFile = path.join(payloadDir, "index.sig");
  if (fs.existsSync(signatureFile)) {
    if (!fs.readFileSync(signatureFile).equals(signatureRaw))
      throw new Error("已有签名不同，拒绝覆盖");
  } else fs.writeFileSync(signatureFile, signatureRaw, { flag: "wx" });
  fs.mkdirSync(path.dirname(output), { recursive: true });
  runPython(python, [
    fileURLToPath(new URL("../archive.py", import.meta.url)),
    path.resolve(payloadDir),
    output,
  ]);
  const check = JSON.parse(
    runPython(python, [
      "-c",
      'import hashlib,json,sys,zipfile\nwith zipfile.ZipFile(sys.argv[1]) as z:\n print(json.dumps([{"name":i.filename,"bytes":i.file_size,"sha256":hashlib.sha256(z.read(i.filename)).hexdigest()} for i in z.infolist()]))',
      output,
    ]),
  );
  const expected = new Map([
    ["index.json", payload.manifestRaw],
    ["index.sig", signatureRaw],
    ["catalog.json", payload.catalogRaw],
  ]);
  if (
    check.length !== 3 ||
    new Set(check.map((row) => row.name)).size !== 3 ||
    check.some(
      (row) =>
        !expected.has(row.name) ||
        row.bytes !== expected.get(row.name).length ||
        row.sha256 !== sha256(expected.get(row.name)),
    )
  )
    throw new Error("封包期间资料变化，ZIP 库存或摘要不符");
  const archive = fs.readFileSync(output);
  return {
    revision: payload.index.revision,
    sequence: payload.index.sequence,
    outFile: output,
    bytes: archive.length,
    sha256: sha256(archive),
    catalogSha256: sha256(payload.catalogRaw),
    publicKey: key.publicKey,
  };
}
