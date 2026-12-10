// Modified by OpenAI - 2026-12-10。
// 使用每次生成的临时密钥验证独立下载描述，不访问生产密钥或远端。
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { generateKeyPairSync, verify } from "node:crypto";
import { test } from "node:test";
import { signPayload, writePayload } from "../../../tools/resource-index/package.mjs";
import { signRelease } from "../../../tools/resource-index/release.mjs";
import { sha256 } from "../../../tools/resource-index/encoding.mjs";

test("独立更新描述核对包并保留签名摘要，拒绝不受信来源与覆盖", () => {
  if (!process.env.APMM_WORK_DIR) throw Error("测试必须设置源码外工作目录");
  const parent = path.join(process.env.APMM_WORK_DIR, "generator", "tests");
  fs.mkdirSync(parent, { recursive: true });
  const root = fs.mkdtempSync(path.join(parent, "release-"));
  const key = generateKeyPairSync("ed25519");
  const publicKey = key.publicKey.export({ type:"spki", format:"der" }).subarray(-32).toString("hex");
  const privateKeyFile = path.join(root, "temporary-key.pem");
  fs.writeFileSync(privateKeyFile, key.privateKey.export({ type:"pkcs8", format:"pem" }));
  const canonical = "UT_Hero_Card_307";
  const catalog = { sections:[{key:"card",category:"heroes",label:"大立绘",group:"cards",assetDir:"card",regex:"^UT_Hero_Card_(\\d+)"}],
    resources:[{key:"card/"+canonical,entityId:"307",canonical,fullName:canonical,applicationSlot:canonical,category:"heroes",section:"card",entityName:"307",sectionLabel:"大立绘",groupKey:"card/"+canonical,files:[],activeHash:null,disabled:false,originalUrl:null}],
    manifest:[],heroes:{},monsters:{},cardNames:{},matchingRules:{aliases:{},overrides:{},rejected:[]},sources:[],relations:[],spriteRegions:[],layouts:[] };
  const payloadDir = path.join(root, "payload"), archiveFile = path.join(root, "catalog.zip");
  writePayload({catalog,revision:"release-test",sequence:1,appRange:"^0.4.29",out:payloadDir});
  signPayload({payloadDir,privateKeyFile,publicKey,outFile:archiveFile});
  const args = {archiveFile,privateKeyFile,publicKey,url:"https://github.com/a190141074/APMM-next/releases/download/resource-index-test/catalog.zip",outFile:path.join(root,"release.json"),summary:"新增角色部位；预览内容独立更新。"};
  signRelease(args);
  const raw = fs.readFileSync(args.outFile);
  const descriptor = JSON.parse(raw);
  assert.equal(descriptor.update.summary, args.summary);
  assert.equal(descriptor.update.sha256, sha256(fs.readFileSync(archiveFile)));
  assert.equal(verify(null,raw,key.publicKey,Buffer.from(fs.readFileSync(args.outFile+".sig","utf8").trim(),"hex")),true);
  assert.throws(()=>signRelease(args),/覆盖/);
  assert.throws(()=>signRelease({...args,outFile:path.join(root,"bad.json"),url:"https://example.invalid/index.zip"}),/受信/);
  assert.throws(()=>signRelease({...args,outFile:path.join(root,"long.json"),summary:"x".repeat(4097)}),/摘要/);
  fs.writeFileSync(path.join(root,"broken.zip"),Buffer.from("invalid archive"));
  assert.throws(()=>signRelease({...args,outFile:path.join(root,"broken.json"),archiveFile:path.join(root,"broken.zip")}),/ZIP/);
});
