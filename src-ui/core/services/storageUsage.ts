// 存储服务仅发送后端类别编号，路径只用于展示。
// 修改记录：2026-11-27，存储契约统一使用 ts-rs 生成类型。
import { call } from "./app";
import type { StorageCategory } from "../ipc/generated/StorageCategory";
import type { StorageUsage } from "../ipc/generated/StorageUsage";
export type { StorageCategory } from "../ipc/generated/StorageCategory";
export type { StorageLocation } from "../ipc/generated/StorageLocation";
export type { StorageUsageEntry } from "../ipc/generated/StorageUsageEntry";
export type { StorageUsage } from "../ipc/generated/StorageUsage";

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
