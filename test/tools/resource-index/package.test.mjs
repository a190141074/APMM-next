// Modified by OpenAI - 2026-12-10
// 签名覆盖原始清单字节，私钥必须显式提供，包库存固定且不可覆盖旧证据。
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { generateKeyPairSync, verify } from "node:crypto";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import {
  writePayload,
  signPayload,
} from "../../../tools/resource-index/package.mjs";
import { sha256 } from "../../../tools/resource-index/catalog.mjs";
const work = process.env.APMM_WORK_DIR;
if (!work) throw new Error("测试需要源码外 APMM_WORK_DIR");
function fixture() {
  const parent = path.join(work, "generator", "tests");
  fs.mkdirSync(parent, { recursive: true });
  const root = fs.mkdtempSync(path.join(parent, "sign-"));
  const key = generateKeyPairSync("ed25519");
  const publicKey = key.publicKey
    .export({ type: "spki", format: "der" })
    .subarray(-32)
    .toString("hex");
  const privateKeyFile = path.join(root, "temporary-key.pem");
  fs.writeFileSync(
    privateKeyFile,
    key.privateKey.export({ type: "pkcs8", format: "pem" }),
  );
  const row = {
    key: "card/UT_Hero_Card_307",
    entityId: "307",
    canonical: "UT_Hero_Card_307",
    fullName: "UT_Hero_Card_307",
    applicationSlot: "UT_Hero_Card_307",
    category: "heroes",
    section: "card",
    entityName: "307",
    sectionLabel: "大立绘",
    groupKey: "card/UT_Hero_Card_307",
    files: [],
    activeHash: null,
    disabled: false,
    originalUrl: null,
  };
  const catalog = {
    sections: [
      {
        key: "card",
        category: "heroes",
        label: "大立绘",
        group: "cards",
        assetDir: "card",
        regex: "^UT_Hero_Card_(\\d+)",
      },
    ],
    resources: [row],
    manifest: [
      {
        canonical: row.canonical,
        section: "card",
        heroId: "307",
        sha256: "1".repeat(64),
        preview: false,
      },
    ],
    heroes: {},
    monsters: {},
    cardNames: {},
    matchingRules: { aliases: {}, overrides: {}, rejected: [] },
    sources: [],
    relations: [],
    spriteRegions: [],
    layouts: [],
  };
  return {
    root,
    catalog,
    key,
    privateKeyFile,
    publicKey,
    payloadDir: path.join(root, "payload"),
    outFile: path.join(root, "index.zip"),
    python: process.env.APMM_TEST_PYTHON || "python",
  };
}
test("签名后ZIP严格包含三个文件，清单大小和摘要对应实际资料字节", () => {
  const f = fixture();
  writePayload({
    catalog: f.catalog,
    evidence: { coverage: "partial" },
    revision: "fixture-a",
    sequence: 1,
    appRange: "^0.4.29",
    out: f.payloadDir,
  });
  const result = signPayload(f);
  const manifestRaw = fs.readFileSync(path.join(f.payloadDir, "index.json"));
  const signature = Buffer.from(
    fs.readFileSync(path.join(f.payloadDir, "index.sig"), "utf8").trim(),
    "hex",
  );
  assert.equal(verify(null, manifestRaw, f.key.publicKey, signature), true);
  const manifest = JSON.parse(manifestRaw),
    catalogRaw = fs.readFileSync(path.join(f.payloadDir, "catalog.json"));
  assert.deepEqual(manifest.files, [
    {
      path: "catalog.json",
      bytes: catalogRaw.length,
      sha256: sha256(catalogRaw),
    },
  ]);
  const inventory = spawnSync(
    f.python,
    [
      "-B",
      "-c",
      "import json,sys,zipfile; print(json.dumps(zipfile.ZipFile(sys.argv[1]).namelist()))",
      f.outFile,
    ],
    { encoding: "utf8" },
  );
  assert.equal(inventory.status, 0, inventory.stderr);
  assert.deepEqual(JSON.parse(inventory.stdout), [
    "catalog.json",
    "index.json",
    "index.sig",
  ]);
  assert.equal(result.publicKey, f.publicKey);
  assert.equal(result.sha256, sha256(fs.readFileSync(f.outFile)));
});
test("没有明确密钥或公钥不匹配时拒绝，不读取其他签名来源", () => {
  const f = fixture();
  writePayload({
    catalog: f.catalog,
    revision: "fixture-a",
    sequence: 1,
    appRange: "^0.4.29",
    out: f.payloadDir,
  });
  assert.throws(
    () => signPayload({ ...f, privateKeyFile: undefined }),
    /明确|显式/,
  );
  assert.throws(() => signPayload({ ...f, publicKey: "2".repeat(64) }), /公钥/);
  assert.equal(fs.existsSync(path.join(f.payloadDir, "index.sig")), false);
});
test("签名前资料篡改或库存夹带额外文件会拒绝", () => {
  const f = fixture();
  writePayload({
    catalog: f.catalog,
    revision: "fixture-a",
    sequence: 1,
    appRange: "^0.4.29",
    out: f.payloadDir,
  });
  fs.appendFileSync(path.join(f.payloadDir, "catalog.json"), "changed");
  assert.throws(() => signPayload(f), /摘要|大小|格式/);
  const other = fixture();
  writePayload({
    catalog: other.catalog,
    revision: "fixture-a",
    sequence: 1,
    appRange: "^0.4.29",
    out: other.payloadDir,
  });
  fs.writeFileSync(path.join(other.payloadDir, "extra.png"), "extra");
  assert.throws(() => signPayload(other), /库存/);
});
test("输出目录和ZIP存在时拒绝覆盖", () => {
  const f = fixture();
  writePayload({
    catalog: f.catalog,
    revision: "fixture-a",
    sequence: 1,
    appRange: "^0.4.29",
    out: f.payloadDir,
  });
  assert.throws(
    () =>
      writePayload({
        catalog: f.catalog,
        revision: "fixture-a",
        sequence: 1,
        appRange: "^0.4.29",
        out: f.payloadDir,
      }),
    /已存在/,
  );
  fs.writeFileSync(f.outFile, "previous");
  assert.throws(() => signPayload(f), /已存在/);
  assert.equal(fs.readFileSync(f.outFile, "utf8"), "previous");
});
