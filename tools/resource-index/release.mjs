// Modified by OpenAI - 2026-12-10。
// 发布描述与资料包分别验签，只准备本地文件，不上传到任何渠道。
import fs from "node:fs";
import path from "node:path";
import { sign, verify } from "node:crypto";
import { spawnSync } from "node:child_process";
import { explicitKey } from "./package.mjs";
import { jsonBytes, sha256 } from "./encoding.mjs";

const trustedUrl = (value) => {
  try {
    const url = new URL(value);
    return !url.username && !url.password && !url.hash && url.protocol === "https:"
      && ((url.hostname === "github.com" && url.pathname.startsWith("/a190141074/APMM-next/releases/"))
        || (url.hostname === "cnb.cool" && url.pathname.startsWith("/astral-weird-egg/astral-party-mod-manager-assets/-/git/raw/main/resource-index/")));
  } catch { return false; }
};

/** 验证固定库存与清单签名，再签发有界摘要和完整 ZIP 下载身份。 */
export function signRelease({ archiveFile, privateKeyFile, publicKey, url, outFile, summary,
  python = process.env.APMM_TEST_PYTHON || "python" }) {
  if (!trustedUrl(url)) throw Error("资源索引下载地址不在受信发布渠道内");
  if (summary !== undefined && (typeof summary !== "string" || Buffer.byteLength(summary) > 4096)) throw Error("更新摘要必须是有界文本");
  const output = path.resolve(outFile);
  if (fs.existsSync(output) || fs.existsSync(output + ".sig")) throw Error("发布描述已存在，拒绝覆盖");
  const stat = fs.lstatSync(archiveFile);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 64 * 1024 * 1024) throw Error("索引包类型或大小无效");
  const rawArchive = fs.readFileSync(archiveFile);
  const inspect = spawnSync(python, ["-B", "-X", "utf8", "-c", `import sys,json,zipfile,hashlib
with zipfile.ZipFile(sys.argv[1]) as z:
 rows=z.infolist()
 assert len(rows)==3 and set(i.filename for i in rows)=={'index.json','index.sig','catalog.json'}
 assert all(not i.is_dir() and (i.external_attr>>16)&0o170000 != 0o120000 and i.file_size <= (32*1024*1024 if i.filename=='catalog.json' else 1024 if i.filename=='index.sig' else 1024*1024) for i in rows)
 print(json.dumps({'manifest':z.read('index.json').decode('utf-8'),'signature':z.read('index.sig').decode('utf-8'),'catalogSha256':hashlib.sha256(z.read('catalog.json')).hexdigest(),'catalogBytes':z.getinfo('catalog.json').file_size}))`, path.resolve(archiveFile)], { encoding: "utf8", windowsHide: true, maxBuffer: 2 * 1024 * 1024 });
  if (inspect.error || inspect.status !== 0) throw Error("发布描述输入不是固定资料 ZIP");
  const data = JSON.parse(inspect.stdout), manifestRaw = Buffer.from(data.manifest);
  const key = explicitKey(privateKeyFile, publicKey);
  if (!/^[a-fA-F0-9]{128}$/.test(data.signature.trim())
    || !verify(null, manifestRaw, key.derived, Buffer.from(data.signature.trim(), "hex"))) throw Error("索引包清单签名无效");
  const manifest = JSON.parse(data.manifest);
  if (manifest.schema !== 1 || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(manifest.revision)
    || !Number.isSafeInteger(manifest.sequence) || manifest.sequence < 1 || manifest.files?.length !== 1
    || manifest.files[0].path !== "catalog.json" || manifest.files[0].bytes !== data.catalogBytes
    || manifest.files[0].sha256 !== data.catalogSha256 || sha256(fs.readFileSync(archiveFile)) !== sha256(rawArchive)) throw Error("索引包库存或修订发生变化");
  const value = { schema: 1, update: { revision: manifest.revision, sequence: manifest.sequence,
    bytes: rawArchive.length, sha256: sha256(rawArchive), url, ...(summary ? { summary } : {}) } };
  const raw = jsonBytes(value), signature = sign(null, raw, key.privateKey);
  if (!verify(null, raw, key.derived, signature)) throw Error("发布描述签名回读失败");
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, raw, { flag: "wx" });
  fs.writeFileSync(output + ".sig", signature.toString("hex") + "\n", { flag: "wx" });
  return { revision: value.update.revision, sequence: value.update.sequence, outFile: output, manifestSha256: sha256(raw), archiveSha256: value.update.sha256 };
}
