import { describe, expect, it, vi } from "vitest";
import { formatStorageBytes, storageUsageService } from "../../../../src-ui/core/services/storageUsage";
const api = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock("../../../../src-ui/core/services/app", () => ({ call: api.call }));

describe("只读存储服务", () => {
  it("按逻辑字节显示零、小文件和 GiB", () => {
    expect(formatStorageBytes(0)).toBe("0 B");
    expect(formatStorageBytes(1023)).toBe("1023 B");
    expect(formatStorageBytes(1536)).toBe("1.5 KiB");
    expect(formatStorageBytes(1073741824)).toBe("1 GiB");
  });
  it("打开位置只发送类别，不发送目录", async () => {
    api.call.mockResolvedValue(undefined);
    await storageUsageService.reveal("vault");
    expect(api.call).toHaveBeenLastCalledWith("storage_location_reveal", {
      category: "vault",
    });
  });
});
