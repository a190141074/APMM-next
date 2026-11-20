/**
 * 用途：将 UI 场景、Mod 素材和独立查看器打成按内容寻址的离线插件。
 * 约束：输入根目录由调用者指定；场景 JSON 保持原字节，素材对象按 SHA-256 去重。
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { spawn } from 'node:child_process';
import {
  copyFile, mkdir, readFile, readdir, realpath, stat, writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PLUGIN_VERSION = '0.1.0';
const APP_RANGE = '>=0.4.12, <0.5.0';
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const VIEWER_FILES = [
  'viewer.css', 'scene-masks.js', 'scene-tint.js', 'scene-text.js', 'render.js',
  'mod-overlay.js', 'preview-state.js', 'preview-controllers.js', 'preview-binding-utils.js',
  'preview-items.js', 'preview-characters.js', 'preview-fashion.js', 'preview-card-detail.js',
  'preview-gallery.js', 'preview-bind.js', 'preview-drag-scroll.js', 'preview-lists.js',
  'preview-visibility.js', 'preview-router.js', 'preview-controls.js', 'preview-navigation.js',
  'mod-viewer.js',
  'export-bundle.js', 'export-boot.js',
];
const HTML_SCRIPT_ORDER = VIEWER_FILES.filter(name => name.endsWith('.js') && !name.startsWith('export-'));
const HASH_PATTERN = /^[a-f0-9]{64}$/;
const BINARY_EXTENSIONS = new Set(['.png', '.webp', '.ttf', '.otf', '.woff', '.woff2']);

/** 将清单中的相对 POSIX 路径限制在对应输入目录内。 */
function safeSourcePath(root, relative) {
  if (typeof relative !== 'string' || !relative || relative.includes('\\') || relative.includes('\0') || relative.startsWith('/') || /^[a-zA-Z]:/.test(relative)) {
    throw new Error('清单路径无效：' + String(relative));
  }
  const segments = relative.split('/');
  if (segments.some(segment => !segment || segment === '.' || segment === '..')) {
    throw new Error('清单路径不安全：' + relative);
  }
  const absolute = path.resolve(root, ...segments);
  const rel = path.relative(root, absolute);
  if (rel.startsWith('..' + path.sep) || rel === '..' || path.isAbsolute(rel)) {
    throw new Error('清单路径越界：' + relative);
  }
  return absolute;
}

async function readJson(filePath) {
  return JSON.parse(await readFile(filePath, 'utf8'));
}

async function digestFile(filePath) {
  const hash = createHash('sha256');
  let bytes = 0;
  for await (const chunk of createReadStream(filePath)) {
    bytes += chunk.length;
    hash.update(chunk);
  }
  return { sha256: hash.digest('hex'), bytes };
}

function mimeFor(relative) {
  switch (path.posix.extname(relative).toLowerCase()) {
    case '.png': return 'image/png';
    case '.webp': return 'image/webp';
    case '.ttf': return 'font/ttf';
    case '.otf': return 'font/otf';
    case '.woff': return 'font/woff';
    case '.woff2': return 'font/woff2';
    default: return 'application/octet-stream';
  }
}

/** 逐项校验源清单并返回经验证的路径映射。 */
async function verifyManifestFiles(inputRoot, relativeRoot, rows, manifestName) {
  if (!Array.isArray(rows)) throw new Error(manifestName + ' 缺少 files 清单。');
  const root = await realpath(safeSourcePath(inputRoot, relativeRoot));
  const files = new Map();
  for (const row of rows) {
    const relative = row?.path;
    const sourcePath = safeSourcePath(root, relative);
    if (!Number.isSafeInteger(row.bytes) || row.bytes < 0 || !HASH_PATTERN.test(row.sha256 ?? '')) {
      throw new Error(manifestName + ' 的大小或 SHA-256 字段无效：' + relative);
    }
    if (files.has(relative)) throw new Error(manifestName + ' 重复列出路径：' + relative);
    const actualPath = await realpath(sourcePath).catch(() => {
      throw new Error(manifestName + ' 列出的文件不存在：' + relative);
    });
    const actualRelative = path.relative(root, actualPath);
    if (actualRelative.startsWith('..' + path.sep) || actualRelative === '..' || path.isAbsolute(actualRelative)) {
      throw new Error(manifestName + ' 的符号链接越过输入目录：' + relative);
    }
    const actual = await digestFile(actualPath);
    if (actual.bytes !== row.bytes || actual.sha256 !== row.sha256) {
      throw new Error(manifestName + ' 的文件大小或哈希不匹配：' + relative);
    }
    files.set(relative, { ...row, sourcePath: actualPath });
  }
  return files;
}

function requireFile(files, relative, context) {
  const row = files.get(relative);
  if (!row) throw new Error(context + ' 引用了未列入清单的文件：' + relative);
  return row;
}

function safeSceneRelative(relative, context) {
  if (typeof relative !== 'string' || relative.includes('\\') || relative.includes('\0') || relative.startsWith('/')) {
    throw new Error(context + ' 的资源路径无效：' + String(relative));
  }
  const segments = relative.split('/');
  if (segments.some(part => !part || part === '.' || part === '..')) {
    throw new Error(context + ' 的资源路径不安全：' + relative);
  }
  return relative;
}

async function verifyViewerSource(viewerRoot) {
  for (const file of VIEWER_FILES) {
    const source = safeSourcePath(viewerRoot, file);
    const info = await stat(source).catch(() => null);
    if (!info?.isFile()) throw new Error('缺少查看器运行文件：' + file);
  }
}

/** 生成只加载主查看器脚本的插件入口，离线导出专用脚本另行列入签名清单。 */
export function makeViewerHtml() {
  const scripts = HTML_SCRIPT_ORDER.map(file => '<script src="' + file + '"></script>').join('') +
    '<script src="plugin-bootstrap.js"></script>';
  return '<!doctype html>\n' +
    '<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>APMM UI 预览插件</title><link rel="stylesheet" href="viewer.css"><style>html,body{margin:0;height:100%;background:#101723}#mod-viewer{height:100%}</style></head><body><main id="mod-viewer"></main>' +
    scripts + '</body></html>\n';
}

/** 生成带 nonce 校验、按页面读取及 Mod 素材映射的隔离 iframe 桥接脚本。 */
export function makeBootstrap() {
  return [
    '/* 用途：在隔离 iframe 中加载插件场景并接收宿主提供的 Mod 预览会话。 */',
    '(async function(){',
    '  "use strict";',
    '  const protocol="apmm.ui-preview",version=1,host=document.getElementById("mod-viewer");',
    '  const nonce=globalThis.crypto?.randomUUID?.()??Array.from(crypto.getRandomValues(new Uint8Array(24)),v=>v.toString(16).padStart(2,"0")).join("");',
    '  const pending=new Map();let index,instance,activePage="Home",activeMode="player",mountedMode,assetMap={},sequence=0,initializeGeneration=0;',
    '  const send=(type,payload={})=>parent.postMessage({protocol,version,type,nonce,...payload},"*");',
    '  const fail=error=>{instance?.dispose();instance=null;mountedMode=undefined;for(const row of pending.values()){clearTimeout(row.timer);row.reject(error);}pending.clear();const message=String(error?.message??error);host.textContent="预览无法加载："+message;send("error",{message});};',
    '  function assetsFor(kind,sceneId){return Object.values(index.resources?.[kind]?.[sceneId]??{});}',
    '  function makeSession(session,page){',
    '    const entry=index.pages.find(row=>row.id===page);if(!entry)throw Error("插件未包含页面："+page);',
    '    const kind=activeMode==="mod"?"official":"player";',
    '    const sceneRow=index.scenes.find(row=>row.kind===kind&&row.page===page);if(!sceneRow)throw Error("插件缺少页面场景："+page);',
    '    const resolved=new Map(assetsFor(kind,sceneRow.id).map(row=>[row.logicalPath,new URL("../"+row.path,location.href).href]));',
    '    for(const [key,value] of Object.entries(assetMap??{})){if(typeof value==="string")resolved.set(key,value);else if(typeof value?.url==="string")resolved.set(key,value.url);}',
    '    const base=session?structuredClone(session):{schema:"apmm.mod-preview",schema_version:1,id:sceneRow.id,scene:null,overrides:{},observations:[],inventory:[],snapshot:{sourceKind:"official-local"}};',
    '    if(!base.scene)throw Error("宿主预览会话缺少场景数据。");',
    '    base.assetUrl=logical=>resolved.get(logical)??(index.playerAssets?.[logical]?new URL("../"+index.playerAssets[logical].path,location.href).href:logical);',
    '    return base;',
    '  }',
    '  async function loadPage(page,state){',
    '    if(parent===window||activeMode==="player"){const kind=activeMode==="mod"?"official":"player",row=index.scenes.find(item=>item.kind===kind&&item.page===page);if(!row)throw Error("插件未包含页面："+page);return {session:{schema:"apmm.mod-preview",schema_version:1,id:row.id,scene:await (await fetch("../"+row.path)).json(),overrides:{},observations:[],inventory:[],snapshot:{sourceKind:"official-local"}}};}',
    '    const requestId=nonce+"-"+(++sequence);',
    '    return new Promise((resolve,reject)=>{const timer=setTimeout(()=>{const row=pending.get(requestId);if(row){pending.delete(requestId);reject(Error("宿主加载页面超时："+page));}},30000);pending.set(requestId,{resolve,reject,page,timer});send("load-page",{requestId,page,viewState:state});});',
    '  }',
    '  function mount(session,page,view){',
    '    const next=makeSession(session,page);',
    '    if(instance&&(activePage!==page||mountedMode!==activeMode||view?.state)){instance.dispose();instance=null;}',
    '    activePage=page;',
    '    if(instance){instance.update(next);return;}',
    '    mountedMode=activeMode;instance=globalThis.APMMModViewer.mount(host,next,{view,loadPage:(wanted,state)=>loadPage(wanted,state).then(result=>makeSession(result.session,wanted)),onState:state=>{activePage=state.page??activePage;send("state",{page:activePage,mode:activeMode,state,viewState:instance?.getView()});}});',
    '  }',
    '  async function initialize(message){',
    '    const generation=++initializeGeneration;',
    '    try{',
    '      const nextIndex=index??await (await fetch("../preview-index.json",{cache:"no-store"})).json();if(generation!==initializeGeneration)return;',
    '      if(nextIndex.schema!=="apmm.ui-preview-index"||nextIndex.version!==1)throw Error("不支持的预览插件索引版本。");',
    '      const mode=message.mode??"player",page=message.page??"Home";let session=message.session;',
    '      if(!session){const kind=mode==="mod"?"official":"player",sceneRow=nextIndex.scenes.find(row=>row.kind===kind&&row.page===page);if(!sceneRow)throw Error("插件未包含页面："+page);session={schema:"apmm.mod-preview",schema_version:1,id:sceneRow.id,scene:await (await fetch("../"+sceneRow.path)).json(),overrides:{},observations:[],inventory:[],snapshot:{sourceKind:"official-local"}};}',
    '      if(generation!==initializeGeneration)return;',
    '      index=nextIndex;assetMap=message.assetMap??{};activeMode=mode;mount(session,page,message.viewState);',
    '    }catch(error){if(generation===initializeGeneration)fail(error);}',
    '  }',
    '  addEventListener("message",event=>{',
    '    if(event.source!==parent)return;const data=event.data;if(data?.protocol!==protocol||data.version!==version||data.nonce!==nonce)return;',
    '    if(data.type==="init"||data.type==="update"){initialize(data);return;}',
    '    if(data.type==="page-session"){const row=pending.get(data.requestId);if(!row||data.page!==row.page)return;pending.delete(data.requestId);clearTimeout(row.timer);if(data.error)row.reject(Error(data.error));else{assetMap=data.assetMap??assetMap;row.resolve(data);}}',
    '  });',
    '  send("ready");',
    '  const startupGeneration=initializeGeneration;try{const loaded=await (await fetch("../preview-index.json",{cache:"no-store"})).json();if(startupGeneration!==initializeGeneration)return;index=loaded;if(!parent||parent===window)await initialize({page:"Home",mode:"player"});}catch(error){if(startupGeneration===initializeGeneration)fail(error);}',
    '})();',
  ].join('\n') + '\n';
}

async function createOutput(outputRoot) {
  const absolute = path.resolve(outputRoot);
  try {
    const existing = await readdir(absolute);
    if (existing.length) throw new Error('输出目录必须为空：' + absolute);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  await mkdir(absolute, { recursive: true });
  return absolute;
}

/**
 * 按清单校验源文件，生成插件索引并把重复素材写成唯一哈希对象。
 * @param {{sourceRoot:string,outputRoot:string,viewerRoot?:string,losslessWebp?:boolean,pillowSite?:string,pythonExecutable?:string,conversionWorkers?:number}} options 输入与运行文件目录、空输出目录及可选无损编码环境。
 * @returns {Promise<{pluginRoot:string,sourceBytes:number,uniqueObjectBytes:number,outputBytes:number,objectCount:number,files:number,buildReportPath:string}>} 构建结果。
 */
export async function buildPreviewPlugin({
  sourceRoot, outputRoot, viewerRoot = path.join(REPO_ROOT, 'plugins/ui-preview/viewer'),
  losslessWebp = false, pillowSite = process.env.APMM_PREVIEW_PILLOW_SITE,
  pythonExecutable = process.env.APMM_PREVIEW_PYTHON,
  conversionWorkers = 4,
} = {}) {
  if (!sourceRoot || !outputRoot) throw new Error('必须显式提供 sourceRoot 和 outputRoot。');
  const inputRoot = await realpath(path.resolve(sourceRoot));
  const runtimeRoot = await realpath(viewerRoot);
  await verifyViewerSource(runtimeRoot);
  const officialManifest = await readJson(safeSourcePath(inputRoot, 'data/assets/official-preview-manifest.json'));
  const playerManifest = await readJson(safeSourcePath(inputRoot, 'player-content/manifest.json'));
  const officialTargetPath = 'ui-preview-targets.json';
  const playerIndexPath = 'index.json';
  if (officialManifest.schema !== 'apmm.official-preview-assets' || officialManifest.version !== 1 || !officialManifest.complete) {
    throw new Error('官方预览清单格式不受支持或未声明完整。');
  }
  if (playerManifest.schema !== 'apmm.player-content' || playerManifest.version !== 1) {
    throw new Error('玩家素材清单格式不受支持。');
  }
  const targets = await readJson(safeSourcePath(inputRoot, 'data/assets/' + officialTargetPath));
  const playerIndexJson = await readJson(safeSourcePath(inputRoot, 'player-content/' + playerIndexPath));
  if (targets.schema !== 'apmm.ui-preview-targets' || targets.version !== 2 || !Array.isArray(targets.pages)) {
    throw new Error('官方预览目标清单格式不受支持。');
  }
  if (playerIndexJson.schema !== 'apmm.player-index' || !Array.isArray(playerIndexJson.assets)) {
    throw new Error('玩家素材索引格式不受支持。');
  }
  if (officialManifest.source?.[0] !== playerManifest.gameVersion || officialManifest.source?.[1] !== playerManifest.catalogHash) {
    throw new Error('官方场景和玩家素材来自不同的游戏版本或资源目录。');
  }
  const officialFiles = await verifyManifestFiles(inputRoot, 'data/assets', officialManifest.files, '官方预览清单');
  const playerFiles = await verifyManifestFiles(inputRoot, 'player-content', playerManifest.files, '玩家素材清单');
  const officialTarget = requireFile(officialFiles, officialTargetPath, '官方目标索引');
  const playerIndex = requireFile(playerFiles, playerIndexPath, '玩家素材索引');

  const pages = [];
  const scenes = [];
  const resources = { official: {}, player: {} };
  const sceneSources = new Map();
  const pageRows = new Set();
  for (const targetPage of targets.pages) {
    const page = targetPage?.page;
    const sceneMeta = playerManifest.scenes?.[page];
    if (typeof page !== 'string' || !sceneMeta?.id || pageRows.has(page)) throw new Error('页面定义重复或缺少来源：' + String(page));
    pageRows.add(page);
    const sourceScenePath = 'ui-scenes/' + sceneMeta.id + '/scene.json';
    const sceneFile = requireFile(officialFiles, sourceScenePath, '官方页面 ' + page);
    const scene = JSON.parse(await readFile(sceneFile.sourcePath, 'utf8'));
    if (scene.schema !== 'apmm.ui-scene' || scene.preview_page !== page || scene.id !== sceneMeta.id || scene.preview_data_version !== 2) {
      throw new Error('页面 ' + page + ' 的场景身份或能力版本不匹配。');
    }
    const sceneResources = {};
    for (const [key, value] of Object.entries({ ...(scene.resources ?? {}), ...(scene.fonts ?? {}) })) {
      const logicalPath = safeSceneRelative(value.path, page + '/' + key);
      const sourceRelative = 'ui-scenes/' + sceneMeta.id + '/' + logicalPath;
      const file = requireFile(officialFiles, sourceRelative, '官方页面 ' + page);
      if (value.sha256 && value.sha256 !== file.sha256) throw new Error('页面 ' + page + ' 的场景资源哈希不匹配：' + logicalPath);
      sceneResources[key] = { logicalPath, path: 'objects/' + file.sha256, sha256: file.sha256, bytes: file.bytes, mime: mimeFor(logicalPath) };
    }
    const outputScenePath = 'scenes/' + page + '/scene.json';
    scenes.push({ id: sceneMeta.id, kind: 'official', page, path: outputScenePath, sha256: sceneFile.sha256, bytes: sceneFile.bytes });
    resources.official[sceneMeta.id] = sceneResources;
    sceneSources.set(outputScenePath, sceneFile);
    const playerScenePath = 'scenes/' + page + '/scene.json';
    const playerSceneFile = requireFile(playerFiles, playerScenePath, '玩家页面 ' + page);
    const playerScene = JSON.parse(await readFile(playerSceneFile.sourcePath, 'utf8'));
    if (playerScene.schema !== 'apmm.ui-scene' || playerScene.preview_page !== page || playerScene.id !== sceneMeta.id || playerScene.preview_data_version !== 2) {
      throw new Error('玩家页面 ' + page + ' 的场景身份或能力版本不匹配。');
    }
    const playerResources = {};
    for (const [key, value] of Object.entries({ ...(playerScene.resources ?? {}), ...(playerScene.fonts ?? {}) })) {
      const logicalPath = safeSceneRelative(value.path, '玩家 ' + page + '/' + key);
      const file = requireFile(playerFiles, 'scenes/' + page + '/' + logicalPath, '玩家页面 ' + page);
      if (value.sha256 && value.sha256 !== file.sha256) throw new Error('玩家页面 ' + page + ' 的场景资源哈希不匹配：' + logicalPath);
      playerResources[key] = { logicalPath, path: 'objects/' + file.sha256, sha256: file.sha256, bytes: file.bytes, mime: mimeFor(logicalPath) };
    }
    const outputPlayerScenePath = 'scenes/player/' + page + '/scene.json';
    scenes.push({ id: sceneMeta.id, kind: 'player', page, path: outputPlayerScenePath, sha256: playerSceneFile.sha256, bytes: playerSceneFile.bytes });
    resources.player[sceneMeta.id] = playerResources;
    sceneSources.set(outputPlayerScenePath, playerSceneFile);
    pages.push({ id: page, label: targetPage.label ?? page, sceneId: sceneMeta.id });
  }
  for (const page of Object.keys(playerManifest.scenes ?? {})) {
    if (!pageRows.has(page)) throw new Error('玩家素材清单包含未列入官方目标的页面：' + page);
  }

  const playerAssets = {};
  for (const asset of playerIndexJson.assets) {
    if (asset.status !== 'ready' || !asset.resource) continue;
    const logicalPath = safeSceneRelative(asset.resource, '玩家素材 ' + (asset.key ?? ''));
    const file = requireFile(playerFiles, logicalPath, '玩家素材索引');
    if (asset.sha256 && asset.sha256 !== file.sha256) throw new Error('玩家素材哈希不匹配：' + logicalPath);
  }
  for (const file of playerFiles.values()) {
    if (!BINARY_EXTENSIONS.has(path.posix.extname(file.path).toLowerCase())) continue;
    const logicalPath = safeSceneRelative(file.path, '玩家素材清单');
    playerAssets[logicalPath] = { path: 'objects/' + file.sha256, sha256: file.sha256, bytes: file.bytes, mime: mimeFor(logicalPath) };
  }

  const pluginRoot = await createOutput(outputRoot);
  const inventory = new Map();
  const objects = new Map();
  let sourceBytes = 0;
  for (const row of [...officialFiles.values(), ...playerFiles.values()]) {
    sourceBytes += row.bytes;
    if (BINARY_EXTENSIONS.has(path.posix.extname(row.path).toLowerCase())) objects.set(row.sha256, row);
  }
  const conversionReportPath = pluginRoot + '.lossless-build.json';
  let conversions = [];
  if (losslessWebp) {
    if (!pillowSite || !pythonExecutable) throw new Error('无损 WebP 构建必须显式提供 Pillow site 和 Python 程序。');
    const jobsPath = pluginRoot + '.lossless-jobs.json';
    const pngRows = [...objects.values()].filter(row => row.path.toLowerCase().endsWith('.png'));
    await writeFile(jobsPath, JSON.stringify({ workers: conversionWorkers, files: pngRows.map(row => ({ sourcePath: row.sourcePath, sha256: row.sha256, bytes: row.bytes })) }), { flag: 'wx' });
    await runLosslessConverter({ pythonExecutable, pillowSite, jobsPath, pluginRoot, reportPath: conversionReportPath });
    const report = await readJson(conversionReportPath);
    conversions = report.conversions;
    const convertedByOriginal = new Map(conversions.map(row => [row.originalSha256, row]));
    for (const kind of Object.values(resources)) {
      for (const sceneResources of Object.values(kind)) {
        for (const resource of Object.values(sceneResources)) applyConversion(resource, convertedByOriginal);
      }
    }
    for (const resource of Object.values(playerAssets)) applyConversion(resource, convertedByOriginal);
    for (const row of pngRows) objects.delete(row.sha256);
    for (const conversion of conversions) {
      if (!conversion.pixelEqual) throw new Error('编码报告未确认 RGBA 像素一致。');
      const objectPath = safeSourcePath(pluginRoot, 'objects/' + conversion.sha256);
      const actual = await digestFile(objectPath);
      if (actual.sha256 !== conversion.sha256 || actual.bytes !== conversion.bytes) throw new Error('编码对象与报告不匹配。');
      objects.set(conversion.sha256, { ...conversion, sourcePath: objectPath, alreadyWritten: true });
    }
  }
  for (const [hash, row] of objects) {
    const outputPath = 'objects/' + hash;
    const destination = safeSourcePath(pluginRoot, outputPath);
    await mkdir(path.dirname(destination), { recursive: true });
    if (!row.alreadyWritten) await copyFile(row.sourcePath, destination);
    inventory.set(outputPath, { path: outputPath, bytes: row.bytes, sha256: row.sha256 });
  }
  for (const [relative, row] of sceneSources) {
    const destination = safeSourcePath(pluginRoot, relative);
    await mkdir(path.dirname(destination), { recursive: true });
    await copyFile(row.sourcePath, destination);
    inventory.set(relative, { path: relative, bytes: row.bytes, sha256: row.sha256 });
  }
  for (const [sourceRelative, outputRelative, metadata] of [
    ['data/assets/' + officialTargetPath, 'indexes/ui-preview-targets.json', officialTarget],
    ['player-content/' + playerIndexPath, 'indexes/player-content-index.json', playerIndex],
  ]) {
    const sourcePath = safeSourcePath(inputRoot, sourceRelative);
    const destination = safeSourcePath(pluginRoot, outputRelative);
    await mkdir(path.dirname(destination), { recursive: true });
    await copyFile(sourcePath, destination);
    inventory.set(outputRelative, { path: outputRelative, bytes: metadata.bytes, sha256: metadata.sha256 });
  }
  for (const relative of ['LICENSE.txt', 'NOTICE.md']) {
    const source = safeSourcePath(REPO_ROOT, relative);
    const destination = safeSourcePath(pluginRoot, relative);
    await copyFile(source, destination);
    inventory.set(relative, { path: relative, ...(await digestFile(destination)) });
  }
  const outputViewerRoot = safeSourcePath(pluginRoot, 'viewer');
  await mkdir(outputViewerRoot, { recursive: true });
  for (const file of VIEWER_FILES) {
    const sourcePath = safeSourcePath(runtimeRoot, file);
    const relative = 'viewer/' + file;
    const destination = safeSourcePath(pluginRoot, relative);
    await copyFile(sourcePath, destination);
    inventory.set(relative, { path: relative, ...(await digestFile(destination)) });
  }
  await writeOutputFile(pluginRoot, inventory, 'viewer/index.html', makeViewerHtml());
  await writeOutputFile(pluginRoot, inventory, 'viewer/plugin-bootstrap.js', makeBootstrap());

  const index = {
    schema: 'apmm.ui-preview-index', version: 1,
    gameVersion: playerManifest.gameVersion, catalogHash: playerManifest.catalogHash,
    sourceStatus: playerManifest.sourceStatus ?? 'unknown',
    criticalResourceFingerprint: playerManifest.criticalResourceFingerprint ?? null,
    pages, scenes, resources,
    playerContentIndex: { path: 'indexes/player-content-index.json', sha256: playerIndex.sha256, bytes: playerIndex.bytes },
    officialTargets: { path: 'indexes/ui-preview-targets.json', sha256: officialTarget.sha256, bytes: officialTarget.bytes },
    playerAssets,
  };
  await writeOutputFile(pluginRoot, inventory, 'preview-index.json', JSON.stringify(index, null, 2) + '\n');

  const files = [...inventory.values()].sort((a, b) => a.path.localeCompare(b.path));
  const manifest = {
    schema: 1, id: 'ui-preview', version: PLUGIN_VERSION, appRange: APP_RANGE,
    protocol: 1, platform: 'windows-x86_64', entrypoint: 'viewer/index.html', files,
  };
  await writeFile(safeSourcePath(pluginRoot, 'plugin.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
  const uniqueObjectBytes = [...objects.values()].reduce((total, row) => total + row.bytes, 0);
  const outputBytes = files.reduce((total, row) => total + row.bytes, 0);
  const buildReportPath = pluginRoot + '.build-report.json';
  const result = { pluginRoot, sourceBytes, uniqueObjectBytes, outputBytes, objectCount: objects.size, files: files.length, buildReportPath };
  await writeFile(buildReportPath, JSON.stringify({
    schema: 'apmm.ui-preview-build', version: 1,
    gameVersion: playerManifest.gameVersion, catalogHash: playerManifest.catalogHash,
    sourceStatus: playerManifest.sourceStatus ?? 'unknown',
    criticalResourceFingerprint: playerManifest.criticalResourceFingerprint ?? null,
    losslessWebp,
    settings: losslessWebp ? { format: 'WEBP', lossless: true, quality: 100, method: 4, exact: true } : null,
    conversions, ...result,
  }, null, 2) + '\n', { flag: 'wx' });
  return result;
}

function applyConversion(resource, byOriginal) {
  const converted = byOriginal.get(resource.sha256);
  if (!converted) return;
  Object.assign(resource, {
    originalSha256: converted.originalSha256, originalBytes: converted.originalBytes,
    path: 'objects/' + converted.sha256, sha256: converted.sha256,
    bytes: converted.bytes, mime: converted.mime,
  });
}

async function runLosslessConverter({ pythonExecutable, pillowSite, jobsPath, pluginRoot, reportPath }) {
  const temp = process.env.APMM_WORK_DIR || 'B:/APMM-next-work';
  await new Promise((resolve, reject) => {
    const child = spawn(pythonExecutable, [
      path.join(REPO_ROOT, 'tools/ui-preview-plugin/convert-lossless.py'), jobsPath,
      path.join(pluginRoot, 'objects'), reportPath,
    ], {
      cwd: REPO_ROOT, stdio: ['ignore', 'inherit', 'inherit'], windowsHide: true,
      env: { ...process.env, PYTHONPATH: path.resolve(pillowSite), PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1', TEMP: temp, TMP: temp },
    });
    child.on('error', reject);
    child.on('exit', code => code === 0 ? resolve() : reject(new Error('无损 WebP 构建失败，退出码：' + code)));
  });
}

async function writeOutputFile(root, inventory, relative, content) {
  const destination = safeSourcePath(root, relative);
  await mkdir(path.dirname(destination), { recursive: true });
  const bytes = Buffer.from(content);
  await writeFile(destination, bytes, { flag: 'wx' });
  inventory.set(relative, { path: relative, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
}

function cliArgs(args) {
  const result = {};
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === '--source-root') result.sourceRoot = args[++index];
    else if (args[index] === '--output') result.outputRoot = args[++index];
    else if (args[index] === '--lossless-webp') result.losslessWebp = true;
    else if (args[index] === '--pillow-site') result.pillowSite = args[++index];
    else if (args[index] === '--python') result.pythonExecutable = args[++index];
    else if (args[index] === '--conversion-workers') result.conversionWorkers = Number(args[++index]);
    else throw new Error('不支持的参数：' + args[index]);
  }
  return result;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    console.log(JSON.stringify(await buildPreviewPlugin(cliArgs(process.argv.slice(2)))));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
