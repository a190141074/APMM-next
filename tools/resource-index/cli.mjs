// Modified by OpenAI - 2026-12-10
// 独立索引生成与签名入口，仅接收显式路径，不查找生产签名密钥。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildCatalog } from "./catalog.mjs";
import { writePayload, signPayload } from "./package.mjs";
import { signRelease } from "./release.mjs";

const project = fileURLToPath(new URL("../../", import.meta.url));
const help = `资源索引工具
  build --cache <来源目录> --verification <已核验JSON> --revision <修订> --sequence <正整数> --out <新资料目录>
    [--config <种子目录>] [--heroes 307,308] [--professional <专业JSON>] [--app-range ^0.4.29] [--evidence <独立证据JSON>]
  sign --payload <资料目录> --key <明确私钥PEM> --public-key <预期32字节公钥hex> --out <新ZIP> [--python <Python路径>]
  release --archive <已签名ZIP> --key <明确私钥PEM> --public-key <预期公钥hex> --url <受信下载地址> --out <新release.json>
    [--summary <新增或修正摘要>] [--python <Python路径>]
生成、包签名和发布描述签名分别执行；只准备本地文件，不读取其他私钥或上传内容。`;

function options(args, known) {
  const values = {};
  for (let index = 0; index < args.length; index += 2) {
    const name = args[index]?.replace(/^--/, ""),
      value = args[index + 1];
    if (
      !args[index]?.startsWith("--") ||
      !known.includes(name) ||
      Object.hasOwn(values, name) ||
      !value ||
      value.startsWith("--")
    )
      throw new Error("未知、重复或缺少值的参数：" + args[index]);
    values[name] = value;
  }
  return values;
}
function requireValues(values, names) {
  for (const name of names)
    if (!values[name]) throw new Error("必须明确提供 --" + name);
}
function isolated(input, outputs) {
  for (const output of outputs.filter(Boolean)) {
    const relative = path.relative(
      fs.realpathSync(input),
      path.resolve(output),
    );
    if (
      !relative.startsWith(".." + path.sep) &&
      relative !== ".." &&
      !path.isAbsolute(relative)
    )
      throw new Error("输出必须在输入资料目录之外的隔离目录");
  }
}

try {
  const [command, ...args] = process.argv.slice(2);
  let result;
  if (!command || ["help", "--help", "-h"].includes(command)) {
    console.log(help);
  } else if (command === "build") {
    const values = options(args, [
      "config",
      "cache",
      "verification",
      "revision",
      "sequence",
      "out",
      "heroes",
      "app-range",
      "evidence",
      "professional",
    ]);
    requireValues(values, [
      "cache",
      "verification",
      "revision",
      "sequence",
      "out",
    ]);
    const configDir = values.config || path.join(project, "config");
    isolated(configDir, [values.out, values.evidence]);
    isolated(values.cache, [values.out, values.evidence]);
    const built = buildCatalog({
      configDir,
      cacheDir: values.cache,
      verificationPath: values.verification,
      heroes: values.heroes?.split(","),
      professionalPath: values.professional,
    });
    const written = writePayload({
      ...built,
      revision: values.revision,
      sequence: Number(values.sequence),
      appRange:
        values["app-range"] ||
        "^" + fs.readFileSync(path.join(project, "VERSION"), "utf8").trim(),
      out: values.out,
      evidencePath: values.evidence,
    });
    result = {
      payloadDir: written.payloadDir,
      evidenceFile: written.evidenceFile,
      revision: written.index.revision,
      sequence: written.index.sequence,
      resourceCount: built.catalog.resources.length,
      sourceCount: built.catalog.sources.length,
      addedResourceKeys: built.evidence.addedResourceKeys,
      coverage: built.evidence.coverage,
    };
  } else if (command === "sign") {
    const values = options(args, [
      "payload",
      "key",
      "public-key",
      "out",
      "python",
    ]);
    requireValues(values, ["payload", "key", "public-key", "out"]);
    isolated(values.payload, [values.out]);
    result = signPayload({
      payloadDir: values.payload,
      privateKeyFile: values.key,
      publicKey: values["public-key"],
      outFile: values.out,
      python: values.python,
    });
  } else if (command === "release") {
    const values = options(args, ["archive", "key", "public-key", "url", "out", "summary", "python"]);
    requireValues(values, ["archive", "key", "public-key", "url", "out"]);
    result = signRelease({ archiveFile: values.archive, privateKeyFile: values.key, publicKey: values["public-key"], url: values.url, outFile: values.out, summary: values.summary, python: values.python });
  } else throw new Error("未知命令，请使用 help");
  if (result) console.log(JSON.stringify(result));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
