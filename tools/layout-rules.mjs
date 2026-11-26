// 测试源码和专用夹具集中到 test/；只扫描宿主维护的目录，不遍历依赖或独立插件。
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

export function checkTestPlacement(root) {
  const issues = [];
  function visit(relative) {
    const directory = path.join(root, relative);
    if (!existsSync(directory)) return;
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) continue;
      const file = path.posix.join(relative, entry.name);
      if (entry.isDirectory()) {
        if (!["node_modules", "__pycache__", ".venv", ".git"].includes(entry.name)) {
          if (/^(?:tests?|fixtures?)$/.test(entry.name)) issues.push(file + "/：测试与专用夹具应放到 test/。");
          else visit(file);
        }
        continue;
      }
      if (!entry.isFile()) continue;
      if (/\.(?:test|spec)\.[cm]?[jt]sx?$|(?:^|_)(?:tests?)\.rs$|^tests?[-_].*\.(?:py|mjs|ps1)$|^verify-.*\.(?:mjs|py|ps1)$/i.test(entry.name)
          || (relative.startsWith("tools") && /(?:fixtures?|ui-checks)\.mjs$/.test(entry.name))) {
        issues.push(file + "：测试或验收入口应放到 test/。");
      }
      if (file.startsWith("src-tauri/src/") && file.endsWith(".rs")
          && /#\[cfg\(test\)\]\s*(?:pub(?:\([^)]*\))?\s+)?mod\s+\w+\s*\{/.test(readFileSync(path.join(root, file), "utf8"))) {
        issues.push(file + "：内联测试模块应提取到 test/rust/ 并保留 cfg/path 接线。");
      }
    }
  }
  for (const relative of ["src-ui", "src-tauri/src", "tools", "workshop-service"]) visit(relative);
  return issues;
}
