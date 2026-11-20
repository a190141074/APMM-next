import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import test from 'node:test';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { buildPreviewPlugin } from './build.mjs';

const workRoot = process.env.APMM_WORK_DIR || 'B:/APMM-next-work';
const pages = ['Home', 'Hero', 'Fashion', 'NewGameLibrary', 'AccountInfo'];
const viewerFiles = [
  'viewer.css', 'scene-masks.js', 'scene-tint.js', 'scene-text.js', 'render.js', 'mod-overlay.js',
  'preview-state.js', 'preview-controllers.js', 'preview-binding-utils.js', 'preview-items.js',
  'preview-characters.js', 'preview-fashion.js', 'preview-card-detail.js', 'preview-gallery.js',
  'preview-bind.js', 'preview-drag-scroll.js', 'preview-lists.js', 'preview-visibility.js',
  'preview-router.js', 'preview-controls.js', 'preview-navigation.js', 'mod-viewer.js',
  'export-bundle.js', 'export-boot.js',
];

function sha(bytes) { return createHash('sha256').update(bytes).digest('hex'); }
async function put(root, relative, value) {
  const target = path.join(root, relative);
  await mkdir(path.dirname(target), { recursive: true });
  const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value);
  await writeFile(target, bytes);
  return { path: relative.replaceAll('\\', '/'), bytes: bytes.length, sha256: sha(bytes) };
}
async function putListed(root, manifestRoot, relative, value) {
  const row = await put(root, relative, value);
  row.path = row.path.slice(manifestRoot.length + 1);
  return row;
}
async function json(root, relative) { return JSON.parse(await readFile(path.join(root, relative), 'utf8')); }

async function fixture(pngBytes) {
  const parent = await mkdtemp(path.join(workRoot, 'ui-preview-builder-test-'));
  const source = path.join(parent, 'source');
  const output = path.join(parent, 'output');
  const officialFiles = [];
  const playerFiles = [];
  const candidates = [];
  const targetPages = [];
  const playerScenes = {};
  const playerAssets = [];
  const sharedPng = pngBytes ?? Buffer.from('same-pixel-data');
  const sharedFont = Buffer.from('same-font-bytes');

  for (const page of pages) {
    const id = 'scene-' + page;
    const officialResourcePath = 'ui-scenes/' + id + '/assets/' + page + '.png';
    const officialFontPath = 'ui-scenes/' + id + '/fonts/' + page + '-font.ttf';
    const officialScene = {
      schema: 'apmm.ui-scene', schema_version: 1, id, preview_page: page, preview_data_version: 2,
      canvas: { width: 10, height: 10 }, root_ids: [], nodes: [],
      resources: { ['official-' + page]: { path: 'assets/' + page + '.png', sha256: sha(sharedPng), application_slot: 'slot-' + page, uv: [0, 0, 1, 1] } },
      fonts: { ['font-' + page]: { path: 'fonts/' + page + '-font.ttf', sha256: sha(sharedFont), family: 'preview-font', aliases: ['SharedFont', 'SharedFont_TMP'] } },
    };
    const sceneBytes = Buffer.from(JSON.stringify(officialScene, null, 2));
    officialFiles.push(await putListed(source, 'data/assets', 'data/assets/ui-scenes/' + id + '/scene.json', sceneBytes));
    officialFiles.push(await putListed(source, 'data/assets', 'data/assets/' + officialResourcePath, sharedPng));
    officialFiles.push(await putListed(source, 'data/assets', 'data/assets/' + officialFontPath, sharedFont));

    const playerResourcePath = 'scenes/' + page + '/assets/' + page + '-mod.png';
    playerFiles.push(await putListed(source, 'player-content', 'player-content/' + playerResourcePath, sharedPng));
    playerAssets.push({ key: 'mod:' + page, resource: playerResourcePath, sha256: sha(sharedPng), status: 'ready' });
    const playerScene = {
      schema: 'apmm.ui-scene', schema_version: 1, id, preview_page: page, preview_data_version: 2,
      canvas: { width: 10, height: 10 }, root_ids: [], nodes: [],
      resources: { ['player-' + page]: { path: 'assets/' + page + '-mod.png', sha256: sha(sharedPng), application_slot: 'player-slot-' + page, uv: [0, 0, 1, 1] } },
      fonts: { ['player-font-' + page]: { path: 'fonts/' + page + '-player.ttf', sha256: sha(sharedFont), family: 'player-font', aliases: ['PlayerFont'] } },
    };
    playerFiles.push(await putListed(source, 'player-content', 'player-content/scenes/' + page + '/scene.json', JSON.stringify(playerScene, null, 2)));
    playerFiles.push(await putListed(source, 'player-content', 'player-content/scenes/' + page + '/fonts/' + page + '-player.ttf', sharedFont));
    playerScenes[page] = { id, name: page + 'Panel' };
    candidates.push({ id, name: page + 'Panel', page, supported: true, packaged: true });
    targetPages.push({ page, label: 'label-' + page });
  }

  const officialTarget = { schema: 'apmm.ui-preview-targets', version: 2, pages: targetPages, candidates, targets: [] };
  officialFiles.push(await putListed(source, 'data/assets', 'data/assets/ui-preview-targets.json', JSON.stringify(officialTarget)));
  const playerIndex = { schema: 'apmm.player-index', version: 1, gameVersion: '3.3.0', assets: playerAssets, diagnostics: [], unreleased: [] };
  playerFiles.push(await putListed(source, 'player-content', 'player-content/index.json', JSON.stringify(playerIndex)));

  for (const name of viewerFiles) await put(source, 'plugins/asset-tool/src/apmm_util/resources/ui-viewer/' + name, 'fixture:' + name);
  await put(source, 'LICENSE.txt', 'test GPL license');
  await put(source, 'NOTICE.md', 'test distribution notice');
  const officialManifest = {
    schema: 'apmm.official-preview-assets', version: 1, pageCount: 5, previewDataVersion: 2,
    complete: true, source: ['3.3.0', 'catalog-test'], files: officialFiles,
  };
  const playerManifest = {
    schema: 'apmm.player-content', version: 1, gameVersion: '3.3.0', catalogHash: 'catalog-test',
    sourceStatus: 'candidate', scenes: playerScenes, files: playerFiles,
  };
  await put(source, 'data/assets/official-preview-manifest.json', JSON.stringify(officialManifest));
  await put(source, 'player-content/manifest.json', JSON.stringify(playerManifest));
  const viewerRoot = path.join(source, 'plugins/asset-tool/src/apmm_util/resources/ui-viewer');
  return { parent, source, output, viewerRoot, officialFiles, playerFiles, sharedPng, sharedFont, playerIndex, viewerFiles };
}

test('builds a compact content-addressed plugin and preserves source scene/index bytes', async t => {
  const f = await fixture();
  t.after(() => rm(f.parent, { recursive: true, force: true }));
  const result = await buildPreviewPlugin({ sourceRoot: f.source, outputRoot: f.output, viewerRoot: f.viewerRoot });
  const manifest = await json(f.output, 'plugin.json');
  const index = await json(f.output, 'preview-index.json');

  assert.equal(manifest.id, 'ui-preview');
  assert.equal(manifest.version, '0.1.0');
  assert.equal(manifest.appRange, '>=0.4.12, <0.5.0');
  assert.equal(manifest.entrypoint, 'viewer/index.html');
  assert.deepEqual(index.pages.map(item => item.id), pages);
  assert.equal(index.scenes.length, 10);
  assert.equal(index.scenes.filter(item => item.kind === 'official').length, 5);
  assert.equal(index.scenes.filter(item => item.kind === 'player').length, 5);
  assert.equal(index.sourceStatus, 'candidate');

  const objects = manifest.files.filter(item => item.path.startsWith('objects/'));
  assert.equal(objects.length, 2, 'duplicate PNGs and fonts share one object each');
  assert.equal(objects.filter(item => item.sha256 === sha(f.sharedPng)).length, 1);
  assert.equal(objects.filter(item => item.sha256 === sha(f.sharedFont)).length, 1);
  assert.equal(result.uniqueObjectBytes, f.sharedPng.length + f.sharedFont.length);

  const officialId = index.pages.find(item => item.id === 'Home').sceneId;
  const mappings = [...Object.values(index.resources.official[officialId]), ...Object.values(index.resources.player[officialId])];
  assert.ok(mappings.some(value => value.logicalPath === 'assets/Home.png' && value.path === 'objects/' + sha(f.sharedPng)));
  assert.ok(mappings.some(value => value.logicalPath === 'fonts/Home-font.ttf' && value.path === 'objects/' + sha(f.sharedFont)));
  assert.ok(mappings.some(value => value.logicalPath === 'assets/Home-mod.png' && value.path === 'objects/' + sha(f.sharedPng)));
  assert.ok(mappings.some(value => value.logicalPath === 'fonts/Home-player.ttf' && value.path === 'objects/' + sha(f.sharedFont)));
  assert.ok(index.playerAssets['scenes/Home/assets/Home-mod.png']);

  const official = index.scenes.find(item => item.page === 'Home');
  assert.deepEqual(
    await readFile(path.join(f.output, official.path)),
    await readFile(path.join(f.source, 'data/assets/ui-scenes/scene-Home/scene.json')),
  );
  assert.deepEqual(
    await readFile(path.join(f.output, index.playerContentIndex.path)),
    await readFile(path.join(f.source, 'player-content/index.json')),
  );
  const player = index.scenes.find(item => item.kind === 'player' && item.page === 'Home');
  assert.deepEqual(
    await readFile(path.join(f.output, player.path)),
    await readFile(path.join(f.source, 'player-content/scenes/Home/scene.json')),
  );
  assert.ok(manifest.files.some(item => item.path === 'indexes/ui-preview-targets.json'));
  assert.ok(manifest.files.some(item => item.path === 'viewer/index.html'));
  assert.ok(manifest.files.some(item => item.path === 'viewer/plugin-bootstrap.js'));
  assert.ok(manifest.files.some(item => item.path === 'LICENSE.txt'));
  assert.ok(manifest.files.some(item => item.path === 'NOTICE.md'));
  for (const file of manifest.files) assert.equal(sha(await readFile(path.join(f.output, file.path))), file.sha256, file.path);
});

test('rejects unsafe paths from source manifests', async t => {
  const f = await fixture();
  t.after(() => rm(f.parent, { recursive: true, force: true }));
  const manifestPath = path.join(f.source, 'player-content/manifest.json');
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  manifest.files.push({ path: '../escape.png', bytes: f.sharedPng.length, sha256: sha(f.sharedPng) });
  await writeFile(manifestPath, JSON.stringify(manifest));
  await assert.rejects(buildPreviewPlugin({ sourceRoot: f.source, outputRoot: f.output, viewerRoot: f.viewerRoot }), /unsafe|path|路径/i);
});

test('rejects source assets whose byte count or digest differs from its manifest', async t => {
  const f = await fixture();
  t.after(() => rm(f.parent, { recursive: true, force: true }));
  await writeFile(path.join(f.source, 'player-content/scenes/Home/assets/Home-mod.png'), 'tampered');
  await assert.rejects(buildPreviewPlugin({ sourceRoot: f.source, outputRoot: f.output, viewerRoot: f.viewerRoot }), /hash|digest|size|摘要|大小|不匹配/i);
});

function crc32(bytes) {
  let value = 0xffffffff;
  for (const byte of bytes) {
    value ^= byte;
    for (let bit = 0; bit < 8; bit += 1) value = (value >>> 1) ^ (value & 1 ? 0xedb88320 : 0);
  }
  return (value ^ 0xffffffff) >>> 0;
}

function testPng() {
  const chunk = (type, data) => {
    const size = Buffer.alloc(4); size.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const checksum = Buffer.alloc(4); checksum.writeUInt32BE(crc32(body));
    return Buffer.concat([size, body, checksum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(64); header.writeUInt32BE(64, 4); header[8] = 8; header[9] = 6;
  const pixels = Buffer.alloc(64 * (64 * 4 + 1));
  for (let y = 0; y < 64; y += 1) for (let x = 0; x < 64; x += 1) {
    const pos = y * 257 + 1 + x * 4;
    pixels.set([32, 96, 160, x < 32 ? 0 : 255], pos);
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header),
    chunk('IDAT', deflateSync(pixels, { level: 0 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}

test('maps original PNG metadata to smaller lossless WebP objects with verified RGBA equality', {
  skip: !process.env.APMM_PREVIEW_PILLOW_SITE,
}, async t => {
  const f = await fixture(testPng());
  t.after(() => rm(f.parent, { recursive: true, force: true }));
  const result = await buildPreviewPlugin({
    sourceRoot: f.source, outputRoot: f.output, viewerRoot: f.viewerRoot,
    losslessWebp: true, pillowSite: process.env.APMM_PREVIEW_PILLOW_SITE,
    pythonExecutable: process.env.APMM_PREVIEW_PYTHON || 'python', conversionWorkers: 1,
  });
  const index = await json(f.output, 'preview-index.json');
  const mapping = index.resources.official['scene-Home']['official-Home'];
  assert.equal(mapping.originalSha256, sha(f.sharedPng));
  assert.equal(mapping.originalBytes, f.sharedPng.length);
  assert.notEqual(mapping.sha256, mapping.originalSha256);
  assert.equal(mapping.mime, 'image/webp');
  assert.ok(mapping.bytes < mapping.originalBytes);
  assert.equal(sha(await readFile(path.join(f.output, mapping.path))), mapping.sha256);
  const report = JSON.parse(await readFile(result.buildReportPath, 'utf8'));
  const conversion = report.conversions.find(row => row.originalSha256 === sha(f.sharedPng));
  assert.equal(conversion.pixelEqual, true);
  assert.equal(conversion.converted, true);
  assert.deepEqual(
    await readFile(path.join(f.output, 'scenes/Home/scene.json')),
    await readFile(path.join(f.source, 'data/assets/ui-scenes/scene-Home/scene.json')),
  );
});
