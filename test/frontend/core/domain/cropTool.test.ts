import { describe, expect, it } from "vitest";
import {
  cropProfileKey,
  cropResourceChoices,
  cropRgba,
  compareRgba,
  defaultCropRect,
  eraseStrokeRgba,
  pairedCropCanonical,
  resolveCropProfile,
  type CropProfileDatabase,
} from "../../../../src-ui/core/domain/cropTool";
import type { ResourceRecord } from "../../../../src-ui/core/ipc/generated/ResourceRecord";

describe("APMM 裁切工具资源点位", () => {
  it("按裁切区域复制 RGBA 像素，且不修改源图", () => {
    const source = Uint8ClampedArray.from({ length: 4 * 3 * 4 }, (_, index) => index);
    const original = source.slice();
    expect([...cropRgba(source, 4, 3, { x: 1, y: 1, width: 2, height: 2 })]).toEqual([
      20, 21, 22, 23, 24, 25, 26, 27, 36, 37, 38, 39, 40, 41, 42, 43,
    ]);
    expect(source).toEqual(original);
  });

  it("比较忽略完全透明像素的隐藏 RGB，并统计可见像素差异", () => {
    const expected = Uint8ClampedArray.from([10, 20, 30, 255, 80, 90, 100, 0]);
    const same = Uint8ClampedArray.from([10, 20, 30, 255, 0, 0, 0, 0]);
    expect(compareRgba(same, expected, 2, 1).exact).toBe(true);
    const changed = Uint8ClampedArray.from([10, 20, 30, 200, 0, 0, 0, 0]);
    expect(compareRgba(changed, expected, 2, 1)).toMatchObject({
      exact: false, changedPixels: 1, maximumError: 55,
    });
  });

  it("后处理擦除只透明化笔刷经过的区域，并保留原裁切像素", () => {
    const source = new Uint8ClampedArray(9 * 3 * 4).fill(255);
    const output = eraseStrokeRgba(source, 9, 3, [{ x: 1, y: 1 }, { x: 7, y: 1 }], 1);
    const alpha = (x: number) => output[(1 * 9 + x) * 4 + 3];
    for (let x = 1; x <= 7; x += 1) expect(alpha(x)).toBe(0);
    expect(alpha(8)).toBe(255);
    expect(source[7]).toBe(255);
  });

  it("根据完整皮肤后缀配对三类目标图片", () => {
    expect(pairedCropCanonical("UT_Hero_Card_101_02_sfw", "card2")).toBe(
      "UT_Hero_Card2_101_02_sfw.png",
    );
    expect(pairedCropCanonical("UT_Hero_Card_101_02.png", "thin_card")).toBe(
      "UT_Hero_ThinCard_101_02.png",
    );
    expect(pairedCropCanonical("UT_Hero_Card_101.png", "role_photos")).toBe(
      "UT_Hero_RolePhoto_101.png",
    );
    expect(pairedCropCanonical("UT_Hero_Card_101_01", "card2")).not.toBe(
      "UT_Hero_Card2_101.png",
    );
  });

  it("只接受同源变体、目标类型和源图尺寸完全匹配的点位", () => {
    const database: CropProfileDatabase = {
      schemaVersion: 1,
      profiles: [
        {
          sourceCanonical: "UT_Hero_Card_101_01.png",
          targetCanonical: "UT_Hero_Card2_101_01.png",
          target: "card2",
          sourceWidth: 1200,
          sourceHeight: 1800,
          rect: { x: 15, y: 20, width: 800, height: 900 },
          status: "needs-review",
        },
      ],
    };
    expect(resolveCropProfile(database, "UT_Hero_Card_101_01", "card2", 1200, 1800)?.rect.x).toBe(15);
    expect(resolveCropProfile(database, "UT_Hero_Card_101", "card2", 1200, 1800)).toBeNull();
    expect(resolveCropProfile(database, "UT_Hero_Card_101_01", "thin_card", 1200, 1800)).toBeNull();
    expect(resolveCropProfile(database, "UT_Hero_Card_101_01", "card2", 800, 1800)).toBeNull();
  });

  it("只提供角色大立绘及目标部位的库原图和候选图", () => {
    const row = {
      category: "heroes",
      entityId: "101",
      entityName: "测试角色",
      variantLabel: "皮肤 01",
      section: "card",
      canonical: "UT_Hero_Card_101_01",
      originalUrl: "D:/outimg/UT_Hero_Card_101_01.png",
      files: [{ hash: "abcdef0123456789", sourceName: "UT_Hero_Card_101_01.png", path: "D:/vault/master.png" }],
    } as unknown as ResourceRecord;
    const ignored = { ...row, section: "busts" } as ResourceRecord;
    expect(cropResourceChoices([row, ignored]).map((choice) => choice.origin)).toEqual([
      "官方",
      "候选",
    ]);
  });

  it("用目标宽高比生成居中初始框并按来源维度区分保存点位", () => {
    expect(defaultCropRect(1000, 1200, 0.5)).toEqual({ x: 200, y: 0, width: 600, height: 1200 });
    expect(defaultCropRect(0, 100, 0.5)).toBeNull();
    expect(cropProfileKey("UT_Hero_Card_101_01", "card2", 1000, 1200)).not.toBe(
      cropProfileKey("UT_Hero_Card_101_01", "card2", 2000, 2400),
    );
  });
});
