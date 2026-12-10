// Modified by OpenAI - 2026-12-10
// 公共资料、清单和核验回执共用确定性字节序列及 SHA-256。
import { createHash } from "node:crypto";
export const sha256 = (raw) => createHash("sha256").update(raw).digest("hex");
export function jsonBytes(value) {
  const ordered = (item) =>
    Array.isArray(item)
      ? item.map(ordered)
      : item && typeof item === "object"
        ? Object.fromEntries(
            Object.keys(item)
              .sort()
              .map((key) => [key, ordered(item[key])]),
          )
        : item;
  return Buffer.from(JSON.stringify(ordered(value)) + "\n");
}
