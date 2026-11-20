/**
 * 用途：用应用配置的 Ed25519 信任根签名 UI 预览插件清单，并打成离线 ZIP。
 * 约束：只签名已经生成的 B 盘插件目录；临时文件和 ZIP 均需显式位于 B 盘。
 */
import { createHash, createPrivateKey, createPublicKey, sign, timingSafeEqual } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { spawnSync } from 'node:child_process';
import {
  mkdir, readFile, readdir, realpath, stat, writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(SCRIPT_PATH), '../..');
const WORK_ROOT = process.env.APMM_WORK_DIR || 'B:/APMM-next-work';

function safeRelative(relative) {
  if (typeof relative !== 'string' || !relative || relative.includes('\\') || relative.includes('\0') || relative.startsWith('/') || /^[a-zA-Z]:/.test(relative)) {
    throw new Error('插件清单路径无效：' + String(relative));
  }
  const parts = relative.split('/');
  if (parts.some(part => !part || part === '.' || part === '..')) throw new Error('插件清单路径不安全：' + relative);
  return parts;
}

function absoluteBPath(value, label) {
  if (!value || !path.isAbsolute(value)) throw new Error(label + ' 必须是绝对路径。');
  const absolute = path.resolve(value);
  if (process.platform === 'win32' && path.parse(absolute).root.toLowerCase() !== 'b:\\') {
    throw new Error(label + ' 必须位于 B 盘。');
  }
  return absolute;
}

async function digestFile(filePath) {
  const hash = createHash('sha256');
  let bytes = 0;
  for await (const chunk of createReadStream(filePath)) {
    bytes += chunk.length;
    hash.update(chunk);
  }
  return { bytes, sha256: hash.digest('hex') };
}

async function listFiles(root, relative = '') {
  const directory = relative ? path.join(root, ...relative.split('/')) : root;
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const name = relative ? relative + '/' + entry.name : entry.name;
    if (entry.isSymbolicLink()) throw new Error('插件目录不能包含符号链接：' + name);
    if (entry.isDirectory()) files.push(...await listFiles(root, name));
    else if (entry.isFile()) files.push(name);
    else throw new Error('插件目录包含不支持的文件项：' + name);
  }
  return files;
}

async function verifyInventory(pluginRoot, manifest) {
  if (!Array.isArray(manifest.files) || !manifest.files.length) throw new Error('插件清单缺少文件库存。');
  if (manifest.files.some(row => row.path === 'plugin.json' || row.path === 'plugin.sig')) {
    throw new Error('plugin.json 与 plugin.sig 不得列入自身签名库存。');
  }
  const inventory = new Map();
  for (const row of manifest.files) {
    const parts = safeRelative(row?.path);
    if (!Number.isSafeInteger(row.bytes) || row.bytes < 0 || !/^[a-f0-9]{64}$/.test(row.sha256 ?? '')) {
      throw new Error('插件文件大小或哈希格式无效：' + row?.path);
    }
    if (inventory.has(row.path)) throw new Error('插件清单重复列出文件：' + row.path);
    const filePath = path.join(pluginRoot, ...parts);
    const metadata = await digestFile(filePath).catch(() => { throw new Error('插件清单文件不存在：' + row.path); });
    if (metadata.bytes !== row.bytes || metadata.sha256 !== row.sha256) throw new Error('插件文件与签名清单不匹配：' + row.path);
    inventory.set(row.path, row);
  }
  if (!inventory.has(manifest.entrypoint)) throw new Error('插件入口未包含在签名清单中。');
  const listed = new Set([...inventory.keys(), 'plugin.json']);
  const signaturePath = path.join(pluginRoot, 'plugin.sig');
  try { await stat(signaturePath); listed.add('plugin.sig'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const actual = await listFiles(pluginRoot);
  const unexpected = actual.filter(name => !listed.has(name));
  const missing = [...listed].filter(name => !actual.includes(name));
  if (unexpected.length || missing.length) {
    throw new Error('插件文件库存不一致；未清单文件：' + unexpected.join(', ') + '；缺失文件：' + missing.join(', '));
  }
}

async function configuredPublicKey(repoRoot) {
  const config = JSON.parse(await readFile(path.join(repoRoot, 'config/auxiliary.json'), 'utf8'));
  if (!/^[a-f0-9]{64}$/i.test(config.publicKey ?? '')) throw new Error('辅助插件信任根公钥配置无效。');
  return config.publicKey.toLowerCase();
}

function publicKeyHex(privateKey) {
  const encoded = createPublicKey(privateKey).export({ format: 'der', type: 'spki' });
  return encoded.subarray(-32).toString('hex');
}

function assertTrustedKey(actualHex, expectedHex) {
  if (!/^[a-f0-9]{64}$/i.test(expectedHex ?? '')) throw new Error('配置的插件信任根公钥格式无效。');
  const actual = Buffer.from(actualHex, 'hex');
  const expected = Buffer.from(expectedHex, 'hex');
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    throw new Error('插件签名私钥与应用配置的信任根公钥不匹配。');
  }
}

function pythonCommand(pythonExecutable) {
  const executable = pythonExecutable || process.env.APMM_PYTHON;
  return executable ? { executable, prefix: [] } : { executable: 'py', prefix: ['-3.12'] };
}

/**
 * 校验插件清单库存，检查 Ed25519 密钥与应用信任根一致后签名并创建 ZIP。
 * @param {{pluginRoot:string,archivePath:string,signingKeyPath?:string,trustedPublicKey?:string,repoRoot?:string,pythonExecutable?:string}} options 插件目录、B 盘 ZIP 目标和测试用密钥覆盖项。
 */
export async function packagePreviewPlugin({
  pluginRoot: pluginRootInput,
  archivePath: archivePathInput,
  signingKeyPath: signingKeyPathInput,
  trustedPublicKey,
  repoRoot = REPO_ROOT,
  pythonExecutable,
} = {}) {
  const pluginRoot = await realpath(absoluteBPath(pluginRootInput, '插件目录'));
  const archivePath = absoluteBPath(archivePathInput, 'ZIP 输出路径');
  if (path.extname(archivePath).toLowerCase() !== '.zip') throw new Error('输出文件必须使用 .zip 扩展名。');
  const relativeArchive = path.relative(pluginRoot, archivePath);
  if (relativeArchive && !relativeArchive.startsWith('..' + path.sep) && !path.isAbsolute(relativeArchive)) {
    throw new Error('ZIP 输出不能位于插件载荷目录内。');
  }
  if (path.parse(archivePath).root.toLowerCase() !== path.parse(pluginRoot).root.toLowerCase()) {
    throw new Error('插件目录和 ZIP 输出必须位于同一个工作盘。');
  }
  try { await stat(archivePath); throw new Error('拒绝覆盖已存在的插件 ZIP：' + archivePath); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }

  const manifestPath = path.join(pluginRoot, 'plugin.json');
  const manifestRaw = await readFile(manifestPath);
  const manifest = JSON.parse(manifestRaw.toString('utf8'));
  if (manifest.schema !== 1 || manifest.id !== 'ui-preview' || manifest.version !== '0.1.0' || manifest.entrypoint !== 'viewer/index.html') {
    throw new Error('插件清单身份或入口不符合 UI 预览插件协议。');
  }
  await verifyInventory(pluginRoot, manifest);

  const signingKeyPath = signingKeyPathInput || process.env.APMM_PLUGIN_SIGNING_KEY || path.join(WORK_ROOT, 'signing/asset-tool-local.pem');
  const privateKey = createPrivateKey(await readFile(signingKeyPath));
  const configured = trustedPublicKey ?? await configuredPublicKey(repoRoot);
  const actualPublicKey = publicKeyHex(privateKey);
  assertTrustedKey(actualPublicKey, configured);
  const signatureText = sign(null, manifestRaw, privateKey).toString('hex') + '\n';
  const signaturePath = path.join(pluginRoot, 'plugin.sig');
  try {
    const existing = await readFile(signaturePath, 'utf8');
    if (existing !== signatureText) throw new Error('已有 plugin.sig 与当前签名密钥不一致，拒绝覆盖。');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    await writeFile(signaturePath, signatureText, { flag: 'wx' });
  }

  const outputDirectory = path.dirname(archivePath);
  await mkdir(outputDirectory, { recursive: true });
  const tempDirectory = path.join(WORK_ROOT, 'temp');
  await mkdir(tempDirectory, { recursive: true });
  const python = pythonCommand(pythonExecutable);
  const child = spawnSync(python.executable, [
    ...python.prefix,
    path.join(repoRoot, 'tools/archive.py'),
    pluginRoot,
    archivePath,
  ], {
    cwd: repoRoot,
    encoding: 'utf8',
    env: { ...process.env, APMM_WORK_DIR: WORK_ROOT, TEMP: tempDirectory, TMP: tempDirectory, PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1' },
    windowsHide: true,
  });
  if (child.error) throw new Error('无法启动插件 ZIP 打包器：' + child.error.message);
  if (child.status !== 0) throw new Error('插件 ZIP 打包失败：' + (child.stderr || child.stdout || 'Python 进程异常退出。').trim());
  const archiveBytes = (await stat(archivePath)).size;
  if (archiveBytes <= 0) throw new Error('插件 ZIP 为空。');
  return { pluginRoot, archivePath, archiveBytes, manifestBytes: manifestRaw.length, signedFileCount: manifest.files.length };
}

function cliArgs(args) {
  const result = {};
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === '--plugin-root') result.pluginRoot = args[++index];
    else if (args[index] === '--output') result.archivePath = args[++index];
    else if (args[index] === '--signing-key') result.signingKeyPath = args[++index];
    else throw new Error('不支持的参数：' + args[index]);
  }
  return result;
}

if (process.argv[1] && path.resolve(process.argv[1]) === SCRIPT_PATH) {
  try {
    console.log(JSON.stringify(await packagePreviewPlugin(cliArgs(process.argv.slice(2)))));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
