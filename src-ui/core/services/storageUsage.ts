// 存储服务仅发送后端类别编号，路径只用于展示。
import { call } from "./app";
// 此契约与 storage_usage.rs 同源；集成时由 ts-rs 导出替换类型声明。
export type StorageCategory =
  | "vault"
  | "index"
  | "originals"
  | "previews"
  | "thumbnails"
  | "derived-cache"
  | "downloads"
  | "apx-cache"
  | "apx-records"
  | "auxiliary"
  | "recovery"
  | "import-staging"
  | "logs"
  | "webview";
export type StorageLocation = {
  path: string;
  state: string;
  canReveal: boolean;
};
export type StorageUsageEntry = {
  category: StorageCategory;
  label: string;
  owner: string;
  rebuildable: boolean;
  protected: boolean;
  bytes: number;
  files: number;
  errorCount: number;
  errors: string[];
  skippedLinks: number;
  overlapRoots: number;
  locations: StorageLocation[];
};
export type StorageUsage = {
  entries: StorageUsageEntry[];
  bytes: number;
  files: number;
};

/** 使用二进制单位展示逻辑字节；磁盘实际分配量由文件系统决定。 */
export function formatStorageBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "未知";
  const units = ["B", "KiB", "MiB", "GiB", "TiB", "PiB"];
  let unit = 0;
  while (bytes >= 1024 && unit < units.length - 1) {
    bytes /= 1024;
    unit++;
  }
  return `${Number(bytes.toFixed(unit ? 1 : 0))} ${units[unit]}`;
}
export const storageUsageService = {
  usage: (): Promise<StorageUsage> => call("storage_usage"),
  reveal: (category: StorageCategory): Promise<void> =>
    call("storage_location_reveal", { category }),
};
