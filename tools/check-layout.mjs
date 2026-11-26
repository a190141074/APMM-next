// 只读检查源码目录职责，及时发现验收产物和插件源码重新混入主项目。
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { checkTestPlacement } from "./layout-rules.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const rootMarkdown = new Set(["README.md", "AGENTS.md", "CHANGELOG.md"]);
const retiredDirectories = new Set(["plugins", "dist", "src", "verification"]);
const issues = checkTestPlacement(root);

for (const entry of readdirSync(root, { withFileTypes: true })) {
  if (entry.isDirectory() && retiredDirectories.has(entry.name)) {
    issues.push(`${entry.name}/：插件源码应放在同级 APMM-plugin-*，本地产物应放在工作盘。`);
  }
  if (!entry.isFile()) continue;
  if (/^verification-|^(exe|license)$|\.(log|jsonl|tmp|bak|zip|msi|exe)$/i.test(entry.name)) {
    issues.push(`${entry.name}：机器证据、安装包和临时标记应保存到源码之外。`);
  }
  if (/\.md$/i.test(entry.name) && !rootMarkdown.has(entry.name)) {
    issues.push(`${entry.name}：长期文档应进入 docs/，过程报告应进入 reports/。`);
  }
}

for (const relative of [
  "test/README.md",
  "test/vitest.config.ts",
  "docs/README.md",
  "docs/CONTRIBUTING.md",
  "docs/legal/NOTICE.md",
  "docs/legal/THIRD_PARTY_NOTICES.md",
  "LICENSE.txt",
]) {
  if (!existsSync(path.join(root, relative))) issues.push(`${relative}：缺少目录入口或必要许可。`);
}

if (existsSync(path.join(root, "tools/runtime"))) {
  issues.push("tools/runtime/：固定运行库由 vendor/runtime/ 统一维护。");
}

console.log(JSON.stringify({ root, issues, passed: issues.length === 0 }, null, 2));
if (issues.length) process.exitCode = 1;
