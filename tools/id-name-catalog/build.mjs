// 默认只读预演与校验；只有 --apply 才写入配置及同步独立资产项目。
import { writeFile } from "node:fs/promises";
import path from "node:path";
import { loadSources } from "./source.mjs";
import { planRuntimeMappings, readConfigs, syncRuntimeMappings } from "./sync-runtime.mjs";

const root = path.resolve(import.meta.dirname, "../..");
const args = process.argv.slice(2);
let apply = false, reportPath;
for (let index = 0; index < args.length; index++) {
  if (args[index] === "--apply") apply = true;
  else if (args[index] === "--report" && args[index + 1]) reportPath = path.resolve(args[++index]);
  else throw Error("未知选项：" + args[index]);
}
if (reportPath) {
  for (const source of [root, path.resolve(root, "../APMM-plugin-asset-tool")]) {
    const relative = path.relative(source, reportPath);
    if (!relative || (!relative.startsWith(".." + path.sep) && !path.isAbsolute(relative)))
      throw Error("机器报告必须保存到源码目录之外。");
  }
}
const source = await loadSources(root);
const original = await readConfigs(root);
const result = apply ? await syncRuntimeMappings(source, original) : planRuntimeMappings(source, original).report;
const text = JSON.stringify({ applied: apply, ...result }, null, 2) + "\n";
if (reportPath) await writeFile(reportPath, text);
process.stdout.write(text);
