// Modified by OpenAI - 2026-12-10
// CLI 用新的隔离目录构建资料，明确传入测试密钥后完成签名。
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { generateKeyPairSync } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import { sha256 } from "../../../tools/resource-index/catalog.mjs";
const project = fileURLToPath(new URL("../../../", import.meta.url));
const tool = path.join(project, "tools/resource-index/cli.mjs");
const work = process.env.APMM_WORK_DIR;
if (!work) throw new Error("测试需要源码外 APMM_WORK_DIR");
function fixture() {
  const parent = path.join(work, "generator", "tests");
  fs.mkdirSync(parent, { recursive: true });
  const root = fs.mkdtempSync(path.join(parent, "cli-"));
  const cache = path.join(root, "cache");
  fs.mkdirSync(cache);
  const raw = Buffer.from(JSON.stringify({ entries: [] }));
  fs.writeFileSync(path.join(cache, "manifest.json"), raw);
  const verification = path.join(root, "verification.json");
  fs.writeFileSync(
    verification,
    JSON.stringify({
      manifestSha256: sha256(raw),
      verifiedEntries: 0,
      failedEntries: 0,
      entries: [],
    }),
  );
  return { root, cache, verification, out: path.join(root, "payload") };
}
const run = (...args) =>
  spawnSync(process.execPath, [tool, ...args], {
    cwd: project,
    encoding: "utf8",
    windowsHide: true,
  });
test("CLI生成指定修订的无图资料并使用明确测试密钥签名", () => {
  const f = fixture();
  const build = run(
    "build",
    "--cache",
    f.cache,
    "--verification",
    f.verification,
    "--revision",
    "cli-a",
    "--sequence",
    "7",
    "--out",
    f.out,
  );
  assert.equal(build.status, 0, build.stderr);
  assert.equal(
    JSON.parse(fs.readFileSync(path.join(f.out, "index.json"))).revision,
    "cli-a",
  );
  assert.deepEqual(fs.readdirSync(f.out).sort(), [
    "catalog.json",
    "index.json",
  ]);
  const keys = generateKeyPairSync("ed25519"),
    keyFile = path.join(f.root, "temporary-key.pem");
  fs.writeFileSync(
    keyFile,
    keys.privateKey.export({ type: "pkcs8", format: "pem" }),
  );
  const publicKey = keys.publicKey
    .export({ type: "spki", format: "der" })
    .subarray(-32)
    .toString("hex");
  const signed = run(
    "sign",
    "--payload",
    f.out,
    "--key",
    keyFile,
    "--public-key",
    publicKey,
    "--out",
    path.join(f.root, "index.zip"),
  );
  assert.equal(signed.status, 0, signed.stderr);
  const result = JSON.parse(signed.stdout);
  assert.equal(result.sequence, 7);
  assert.equal(result.publicKey, publicKey);
  assert.equal(result.sha256, sha256(fs.readFileSync(result.outFile)));
  assert.equal(signed.stdout.includes("PRIVATE KEY"), false);
});
test("CLI拒绝未知参数和输入资料目录内的输出", () => {
  const f = fixture();
  assert.notEqual(run("build", "--unknown", "value").status, 0);
  const result = run(
    "build",
    "--cache",
    f.cache,
    "--verification",
    f.verification,
    "--revision",
    "cli-a",
    "--sequence",
    "1",
    "--out",
    path.join(f.cache, "output"),
  );
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /输入|隔离/);
  assert.equal(fs.existsSync(path.join(f.cache, "output")), false);
});
