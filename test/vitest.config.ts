import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

const root = fileURLToPath(new URL("../", import.meta.url));
const cacheRoot = process.env.APMM_VITE_CACHE_DIR ||
  (process.env.APMM_WORK_DIR ? path.join(process.env.APMM_WORK_DIR, "vite-cache") : undefined);
if (!cacheRoot) {
  throw new Error("前端测试需先设置源码外的 APMM_WORK_DIR 或 APMM_VITE_CACHE_DIR。");
}

export default defineConfig({
  root,
  // 测试沿用 React 转换，不加载生产预览服务或其数据源。
  plugins: [react()],
  cacheDir: path.join(cacheRoot, "vitest"),
  test: {
    include: ["test/frontend/**/*.test.{ts,tsx}"],
  },
});
