// Modified by OpenAI - 2026-12-11。
// 最终程序的双库资料验收：只写 B 盘隔离库，未来部位仅作为未发布测试样本。
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { NativeRun, completed, fileHash } from "./reference-native-helpers.mjs";
const mode = process.argv[2] ?? "--plan";
assert.ok(["--plan", "--execute"].includes(mode));
if (mode === "--plan") {
  console.log("设置 APMM_BUILD_REPORT、APMM_BACKGROUND_LAUNCHER、APMM_TEST_PYTHON、APMM_WORK_DIR、APMM_RESOURCE_INDEX_INPUTS。输入 schema=1；release/future 含 path,sha256,revision,sequence；cases 含 path,sha256,category,entityId,sectionKey,canonical,future。");
} else {
  const input = JSON.parse(readFileSync(process.env.APMM_RESOURCE_INDEX_INPUTS, "utf8"));
  assert.equal(input.schema, 1);
  for (const row of [input.release, input.future, ...input.cases]) {
    assert.ok(path.isAbsolute(row.path) && existsSync(row.path));
    assert.equal(fileHash(row.path), row.sha256);
  }
  const runs = [];
  let failure;
  const slot = (r) => ({ category:r.category,heroId:r.entityId,sectionKey:r.sectionKey,canonical:r.canonical });
  function make(name) {
    const run = new NativeRun(name, false);
    runs.push(run);
    mkdirSync(run.data, { recursive:true });
    const game = path.join(run.output, "game", "modimg");
    mkdirSync(game, { recursive:true });
    writeFileSync(run.libraryPath, JSON.stringify({ version:1,settings:{modimgPath:game,updateAutoCheck:false,resourceIndexAutoCheck:false,monitorDirectories:false,previewDownloadPrompt:false},heroes:{},monsters:{},workshop:{},externalBindings:{} }), {flag:"wx"});
    run.evidence.gameRoot = game;
    return run;
  }
  function freeze(run) {
    for (const r of run.build.files) assert.equal(fileHash(path.join(run.appDir,r.path)),r.sha256);
    assert.deepEqual(readdirSync(run.evidence.gameRoot),[]);
  }
  async function install(run, row) {
    const before = fileHash(run.libraryPath);
    const receipt = await completed(run.runtime,await run.runtime.call("resource_index_import",{path:row.path}));
    assert.equal(receipt.kind,"resource-index-update");
    const status = await run.runtime.call("resource_index_status");
    assert.equal(status.revision,row.revision);
    assert.equal(status.sequence,row.sequence);
    assert.equal((await run.runtime.call("workspace_snapshot")).catalog.revision,row.revision);
    assert.equal(fileHash(run.libraryPath),before,"公共资料改写 Library");
    (run.evidence.indexes ??= []).push({status,librarySha256:before});
    freeze(run);
  }
  async function task(run,kind,args) {
    return completed(run.runtime,await run.runtime.call("task_execute",{kind,title:"独立资料发行验收",args}));
  }
  function candidate(run,row) {
    const lib = run.library(), map = row.category === "monsters" ? lib.monsters : lib.heroes;
    const file = map[row.entityId]?.sections[row.sectionKey]?.resources[row.canonical]?.files.find((f)=>f.hash===row.sha256);
    assert.ok(file,"缺少完整候选身份："+row.canonical);
    assert.equal(fileHash(path.join(run.data,"vault",file.relPath)),row.sha256);
    return {...slot(row),sha256:row.sha256};
  }
  async function imports(run) {
    const dir = path.join(run.output,"png-input");
    mkdirSync(dir);
    const copied = input.cases.map((row)=>{const file=path.join(dir,row.canonical+".png");copyFileSync(row.path,file);return {row,path:file};});
    const matches = await run.runtime.call("images_match_drop",{paths:copied.map((r)=>r.path),catalogRevision:input.future.revision});
    for (const item of copied) assert.deepEqual(matches.find((r)=>r.path===item.path)?.target,slot(item.row));
    const receipt = await task(run,"images-import",{paths:copied.map((r)=>r.path),targets:Object.fromEntries(copied.map((r)=>[r.path,slot(r.row)])),catalogRevision:input.future.revision,dropMode:false});
    for (const r of input.cases) assert.equal(receipt.result.find((x)=>x.canonical===r.canonical)?.ok,true);
    run.evidence.candidates=input.cases.map((r)=>candidate(run,r));
    freeze(run);
  }
  async function preset(run) {
    const created=await run.runtime.call("preset_create",{name:"独立资料验收",scope:"local",selected:input.cases.map(slot)});
    await run.runtime.call("preset_update",{id:created.id,name:"独立资料验收",items:input.cases.map((r)=>({...slot(r),hash:r.sha256,displayName:r.canonical}))});
    const detail=await run.runtime.call("preset_detail",{id:created.id});
    assert.equal(detail.canApply,true);
    assert.deepEqual(detail.issues,[]);
    assert.equal(detail.preset.items.length,input.cases.length);
    run.evidence.preset={id:created.id,canApply:detail.canApply,items:detail.preset.items};
    freeze(run);
  }
  try {
    const first=make("index-release"), seed=await first.start("native");
    assert.equal(seed.catalog.sequence,0);
    assert.equal(seed.resources.length,4094);
    const futureRow=input.cases.find((r)=>r.future);
    assert.equal((await first.runtime.call("resource_index_query",{reference:futureRow.sectionKey+"/"+futureRow.canonical})).resource, null);
    await install(first,input.release);
    await install(first,input.future);
    const query=await first.runtime.call("resource_index_query",{reference:futureRow.sectionKey+"/"+futureRow.canonical,catalogRevision:input.future.revision});
    assert.equal(query.resource.canonical,futureRow.canonical);
    await imports(first);
    await preset(first);
    // 此密码仅用于本次隔离样本，不读取玩家密码。
    const password="resource-index-native-isolated-sample";
    const exported=await task(first,"package-export",{destination:path.join(first.output,"new-resources.apmod"),password,items:input.cases.map((r)=>({category:r.category,entityId:r.entityId,sectionKey:r.sectionKey,canonical:r.canonical,hash:r.sha256})),includeApplicationState:false,maxVolumeBytes:536870912});
    assert.equal(exported.result.files,input.cases.length);
    const file=exported.result.path,sha256=fileHash(file);
    assert.ok(file.startsWith(first.output));
    first.evidence.exported={path:file,sha256};
    freeze(first);
    first.checks.push("正式资料、未来部位独立更新、无图 PNG 导入和预设通过");
    await first.stop();
    const second=make("index-readback");
    await second.start("native");
    await install(second,input.future);
    assert.equal(fileHash(file),sha256);
    const inspected=await second.runtime.call("package_import_inspect",{args:{path:file,password}});
    assert.equal(inspected.files.length,input.cases.length);
    for (const r of input.cases) {
      const actual=inspected.files.find((f)=>f.canonical===r.canonical);
      assert.equal(actual?.hash,r.sha256);
      assert.equal(actual?.entityId,r.entityId);
      assert.equal(actual?.sectionKey,r.sectionKey);
      assert.equal(actual?.category,r.category);
    }
    assert.equal(await second.runtime.call("package_import_commit",{args:{path:file,password,selectedHashes:[],applyMode:"importOnly"}}),input.cases.length);
    second.evidence.candidates=input.cases.map((r)=>candidate(second,r));
    await preset(second);
    freeze(second);
    second.checks.push("第二全新库回读真实加密包，保留身份和 PNG 摘要，未写游戏夹具");
  } catch(error) {failure=error;}
  const reports=[];
  for (const run of runs) reports.push(await run.finish(failure));
  const summary={passed:!failure&&reports.every((r)=>r.passed),reports:reports.map((r)=>path.join(r.output,"report.json")),error:failure?String(failure.stack??failure):null};
  writeFileSync(path.join(process.env.APMM_WORK_DIR,"resource-index-release-summary.json"),JSON.stringify(summary,null,2));
  console.log(JSON.stringify(summary,null,2));
  process.exitCode=summary.passed?0:1;
}
