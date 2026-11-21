// 由同版证据增补名称与槽位；分类副本只交给同级资产工具现有入口生成。
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { runtimeContext } from "./runtime-evidence.mjs";
import { collectRuntimeReferences } from "./runtime-references.mjs";
import { patchRuntimeNames } from "./runtime-names.mjs";
import { patchRuntimeResources } from "./runtime-resources.mjs";

const files = { heroes: "heroes.json", monsters: "monsters.json", cards: "card_names.json",
  chips: "chip_names.json", resources: "resources.json", sections: "sections.json" };

/** 延续已有缩进、换行和角色表单行格式，避免增补名称时重排整张字典。 */
export function serializeConfig(value, previous) {
  const indentation = previous.match(/^[ \t]+(?=["{\[])/m)?.[0] || "  ";
  const compact = !Array.isArray(value) && /:\s*\{.+\}\s*,?$/.test(previous.split(/\r?\n/)[1] || "") &&
    Object.values(value).every((row) => row && typeof row === "object" && Object.values(row).every((field) => typeof field === "string"));
  const text = compact ? "{\n" + Object.entries(value).map(([key, row]) => indentation + JSON.stringify(key) + ": { " +
    Object.entries(row).map(([field, content]) => JSON.stringify(field) + ": " + JSON.stringify(content)).join(", ") + " }").join(",\n") + "\n}\n" :
    JSON.stringify(value, null, indentation) + "\n";
  return previous.includes("\r\n") ? text.replaceAll("\n", "\r\n") : text;
}

export async function readConfigs(projectRoot) {
  const config = {};
  for (const [key, name] of Object.entries(files))
    config[key] = JSON.parse(await readFile(path.join(projectRoot, "config", name), "utf8"));
  return config;
}

/** 只在内存中计算增补，既有槽位、候选状态与人工名称优先。 */
export function planRuntimeMappings(source, original) {
  const config = structuredClone(original);
  const context = collectRuntimeReferences(runtimeContext(source, config.sections));
  const names = patchRuntimeNames(context, config);
  const resources = patchRuntimeResources(context, config.resources);
  return { config, report: { sourceStatus: source.sourceIdentity.sourceStatus,
    gameVersion: source.sourceIdentity.gameVersion, sourceValidation: source.sourceValidation,
    ...names, ...resources, referencedTextureSlots: context.claims.size,
    missingReferencedTextures: context.missing.size, unclassifiedReferencedTextures: context.unclassified.size } };
}

/** 执行明确请求的配置同步，不写用户库、游戏目录或内嵌插件目录。 */
export async function syncRuntimeMappings(source, original = undefined) {
  original ??= await readConfigs(source.projectRoot);
  const { config, report } = planRuntimeMappings(source, original);
  const changedFiles = [];
  for (const [key, name] of Object.entries(files)) {
    if (key === "sections" || JSON.stringify(original[key]) === JSON.stringify(config[key])) continue;
    const relative = "config/" + name;
    const absolute = path.join(source.projectRoot, relative);
    const previous = await readFile(absolute, "utf8");
    await writeFile(absolute, serializeConfig(config[key], previous));
    changedFiles.push(relative);
  }
  const pluginRoot = path.resolve(source.projectRoot, "../APMM-plugin-asset-tool");
  const result = spawnSync(process.execPath, ["tools/sync-definitions.mjs"], { cwd: pluginRoot,
    env: { ...process.env, APMM_DESKTOP_DIR: source.projectRoot, APMM_WORK_DIR: process.env.APMM_WORK_DIR || "B:/APMM-next-work" },
    stdio: "pipe", encoding: "utf8", windowsHide: true });
  if (result.error || result.status !== 0) throw result.error || Error(result.stderr || "独立资产分类同步失败。");
  return { ...report, changedFiles, pluginSynchronization: result.stdout.trim() };
}
