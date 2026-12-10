// Modified by OpenAI - 2026-12-10。
// 布局来源只接受同批次库存，未核验原图集不取得切片摘要。
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { projectLayout } from "../../../tools/resource-index-layout.mjs";
import { sha256 } from "../../../tools/resource-index/encoding.mjs";

test("同批次切片绑定原节点，缺图集摘要保持记录状态", () => {
  if (!process.env.APMM_WORK_DIR) throw Error("测试必须设置工作盘");
  const parent=path.join(process.env.APMM_WORK_DIR,"generator","tests");
  fs.mkdirSync(parent,{recursive:true});
  const root=fs.mkdtempSync(path.join(parent,"layout-"));
  fs.mkdirSync(path.join(root,"objects"));
  const png=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jS1kAAAAASUVORK5CYII=","base64");
  const digest=sha256(png);
  fs.writeFileSync(path.join(root,"objects",digest),png);
  const scene={id:"scene-a",nodes:[{id:"node-a",image:{resource:"sprite-a"}}],resources:{"sprite-a":{path:"assets/a.png",width:1,height:1,atlas_resource:"atlas-a",atlas_size:[4,4],rect:[1,1,1,1],original_size:[1,1],offset:[0,0],rotated:false}}};
  fs.writeFileSync(path.join(root,"scene.json"),JSON.stringify(scene));
  fs.writeFileSync(path.join(root,"preview-index.json"),JSON.stringify({resources:{"scene-a":{"sprite-a":{logicalPath:"assets/a.png",path:"objects/"+digest,sha256:digest,bytes:png.length}}}}));
  const result=projectLayout(root,"scene.json",["node-a"]);
  assert.equal(result.professional.layouts[0].nodes[0].sourceSha256,digest);
  assert.equal(result.professional.sources[1].sha256,undefined);
  assert.equal(result.professional.sources[1].sourceStatus,"recorded-not-rehashed");
  assert.throws(()=>projectLayout(root,"scene.json",["node-a","node-a"]),/重复/);
  assert.throws(()=>projectLayout(root,"scene.json",["missing"]),/引用/);
  fs.appendFileSync(path.join(root,"objects",digest),"changed");
  assert.throws(()=>projectLayout(root,"scene.json",["node-a"]),/摘要/);
});
