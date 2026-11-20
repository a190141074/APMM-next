import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, verify } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import test from 'node:test';
import path from 'node:path';
import { packagePreviewPlugin } from './package.mjs';

const workRoot = process.env.APMM_WORK_DIR || 'B:/APMM-next-work';
const hash = value => createHash('sha256').update(value).digest('hex');

async function fixture() {
  const parent = await mkdtemp(path.join(workRoot, 'ui-preview-package-test-'));
  const payload = path.join(parent, 'payload');
  const archivePath = path.join(parent, 'ui-preview-test.zip');
  await mkdir(path.join(payload, 'viewer'), { recursive: true });
  await mkdir(path.join(payload, 'objects'), { recursive: true });
  const html = Buffer.from('<!doctype html><title>test</title>');
  const object = Buffer.from('one content-addressed image');
  await writeFile(path.join(payload, 'viewer/index.html'), html);
  await writeFile(path.join(payload, 'objects/test-object'), object);
  const manifest = {
    schema: 1, id: 'ui-preview', version: '0.1.0', appRange: '>=0.4.12, <0.5.0',
    protocol: 1, platform: 'windows-x86_64', entrypoint: 'viewer/index.html',
    files: [
      { path: 'objects/test-object', bytes: object.length, sha256: hash(object) },
      { path: 'viewer/index.html', bytes: html.length, sha256: hash(html) },
    ],
  };
  const rawManifest = Buffer.from(JSON.stringify(manifest, null, 2) + '\n');
  await writeFile(path.join(payload, 'plugin.json'), rawManifest);
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const privateKeyPath = path.join(parent, 'ephemeral-test-key.pem');
  await writeFile(privateKeyPath, privateKey.export({ type: 'pkcs8', format: 'pem' }));
  const trustedPublicKey = publicKey.export({ type: 'spki', format: 'der' }).subarray(-32).toString('hex');
  return { parent, payload, archivePath, rawManifest, privateKeyPath, publicKey, trustedPublicKey, manifest };
}

test('signs the exact manifest and archives the complete payload inventory', async t => {
  const f = await fixture();
  t.after(() => rm(f.parent, { recursive: true, force: true }));
  const result = await packagePreviewPlugin({
    pluginRoot: f.payload, archivePath: f.archivePath, signingKeyPath: f.privateKeyPath,
    trustedPublicKey: f.trustedPublicKey, pythonExecutable: process.env.PYTHON_EXECUTABLE || 'python',
  });

  const signature = Buffer.from((await readFile(path.join(f.payload, 'plugin.sig'), 'utf8')).trim(), 'hex');
  assert.ok(verify(null, f.rawManifest, f.publicKey, signature));
  assert.ok(result.archiveBytes > 0);

  const inspect = spawnSync(process.env.PYTHON_EXECUTABLE || 'python', ['-c',
    'import json,sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); print(json.dumps({"names":sorted(z.namelist()),"bad":z.testzip()}))',
    f.archivePath,
  ], { encoding: 'utf8', env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' } });
  assert.equal(inspect.status, 0, inspect.stderr);
  const inventory = JSON.parse(inspect.stdout.trim());
  assert.equal(inventory.bad, null);
  assert.deepEqual(inventory.names, ['objects/test-object', 'plugin.json', 'plugin.sig', 'viewer/index.html']);
});

test('rejects an inventory mismatch before signing or archiving', async t => {
  const f = await fixture();
  t.after(() => rm(f.parent, { recursive: true, force: true }));
  await writeFile(path.join(f.payload, 'objects/test-object'), 'modified');
  await assert.rejects(packagePreviewPlugin({
    pluginRoot: f.payload, archivePath: f.archivePath, signingKeyPath: f.privateKeyPath,
    trustedPublicKey: f.trustedPublicKey,
  }), /inventory|hash|size|清单|哈希|大小/i);
});

test('rejects a signing key that does not match the configured trust root', async t => {
  const f = await fixture();
  t.after(() => rm(f.parent, { recursive: true, force: true }));
  await assert.rejects(packagePreviewPlugin({
    pluginRoot: f.payload, archivePath: f.archivePath, signingKeyPath: f.privateKeyPath,
    trustedPublicKey: '00'.repeat(32),
  }), /public key|trust|公钥|信任/i);
});
