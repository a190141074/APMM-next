import type { ResourceRecord } from "../ipc/generated/ResourceRecord";

export const CROP_TARGETS = [
  { key: "card2", label: "小立绘", ratio: 420 / 684, prefix: "UT_Hero_Card2_" },
  { key: "thin_card", label: "迷你立绘", ratio: 128 / 308, prefix: "UT_Hero_ThinCard_" },
  { key: "role_photos", label: "海报", ratio: 240 / 340, prefix: "UT_Hero_RolePhoto_" },
] as const;
export type CropTarget = (typeof CROP_TARGETS)[number]["key"];
export type CropRect = { x: number; y: number; width: number; height: number };
export type CropProfile = {
  sourceCanonical: string;
  targetCanonical: string;
  target: CropTarget;
  sourceWidth: number;
  sourceHeight: number;
  rect: CropRect;
  score?: number;
  status: "needs-review" | "verified" | "manual" | "missing-reference" | "needs-calibration";
};
export type CropProfileDatabase = { schemaVersion: 1; profiles: CropProfile[] };

const sourcePrefix = "UT_Hero_Card_";

export function cropCanonical(value: string) {
  return value.toLowerCase().endsWith(".png") ? value : value + ".png";
}

/** 只生成保留完整皮肤后缀的一对一目标资源名。 */
export function pairedCropCanonical(sourceCanonical: string, target: CropTarget) {
  const name = cropCanonical(sourceCanonical);
  if (!name.startsWith(sourcePrefix) || name.length <= sourcePrefix.length + 4) return null;
  const suffix = name.slice(sourcePrefix.length);
  const definition = CROP_TARGETS.find((row) => row.key === target);
  return definition ? definition.prefix + suffix : null;
}

export function defaultCropRect(sourceWidth: number, sourceHeight: number, aspect: number): CropRect | null {
  if (
    !Number.isSafeInteger(sourceWidth) ||
    !Number.isSafeInteger(sourceHeight) ||
    sourceWidth < 1 ||
    sourceHeight < 1 ||
    !Number.isFinite(aspect) ||
    aspect <= 0
  ) return null;
  const width = Math.min(sourceWidth, Math.floor(sourceHeight * aspect));
  const height = Math.min(sourceHeight, Math.floor(width / aspect));
  if (width < 1 || height < 1) return null;
  return {
    x: Math.floor((sourceWidth - width) / 2),
    y: Math.floor((sourceHeight - height) / 2),
    width,
    height,
  };
}

export function cropProfileKey(sourceCanonical: string, target: CropTarget, width: number, height: number) {
  return [cropCanonical(sourceCanonical), target, width, height].join("|");
}

/** 点位绑定精确大立绘变体和原图尺寸，不从同角色其他皮肤回退。 */
export function resolveCropProfile(
  database: CropProfileDatabase,
  sourceCanonical: string,
  target: CropTarget,
  width: number,
  height: number,
) {
  const canonical = cropCanonical(sourceCanonical);
  const targetCanonical = pairedCropCanonical(canonical, target);
  if (!targetCanonical || !Array.isArray(database?.profiles)) return null;
  const profile = database.profiles.find(
    (row) =>
      row.sourceCanonical === canonical &&
      row.targetCanonical === targetCanonical &&
      row.target === target &&
      row.sourceWidth === width &&
      row.sourceHeight === height &&
      row.rect &&
      [row.rect.x, row.rect.y, row.rect.width, row.rect.height].every(Number.isSafeInteger) &&
      row.rect.x >= 0 && row.rect.y >= 0 && row.rect.width > 0 && row.rect.height > 0 &&
      row.rect.x + row.rect.width <= width &&
      row.rect.y + row.rect.height <= height,
  );
  return profile ?? null;
}

/** 从实际工作区只列出角色大立绘及三个对应部位的官方图和候选图。 */
export function cropResourceChoices(resources: readonly ResourceRecord[]) {
  return resources
    .filter((row) => row.category === "heroes" && ["card", "card2", "thin_card", "role_photos"].includes(row.section))
    .flatMap((row) => {
      const choices = [];
      if (row.originalUrl) {
        choices.push({
          id: row.section + "|" + row.canonical + "|original",
          section: row.section,
          canonical: cropCanonical(row.canonical),
          entityId: row.entityId,
          label: row.entityName + " · " + (row.variantLabel || row.canonical) + " · 官方",
          path: row.originalUrl,
          origin: "官方" as const,
        });
      }
      for (const file of row.files) {
        choices.push({
          id: row.section + "|" + row.canonical + "|" + file.hash,
          section: row.section,
          canonical: cropCanonical(file.sourceName || row.canonical),
          entityId: row.entityId,
          label: row.entityName + " · " + (row.variantLabel || row.canonical) + " · 候选 " + file.hash.slice(0, 8),
          path: file.path,
          origin: "候选" as const,
        });
      }
      return choices;
    });
}

/** 检查裁切矩形完全位于原图范围内。 */
export function validateCropRect(value: unknown, sourceWidth: number, sourceHeight: number): CropRect | null {
  if (!value || typeof value !== "object") return null;
  const rect = value as CropRect;
  if (![rect.x, rect.y, rect.width, rect.height].every(Number.isSafeInteger)) return null;
  if (rect.x < 0 || rect.y < 0 || rect.width < 1 || rect.height < 1) return null;
  if (!Number.isSafeInteger(sourceWidth) || !Number.isSafeInteger(sourceHeight)) return null;
  if (rect.x + rect.width > sourceWidth || rect.y + rect.height > sourceHeight) return null;
  return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
}

/** 按原始 RGBA 行复制裁切区域，不改变或重采样源图片。 */
export function cropRgba(source: Uint8ClampedArray, sourceWidth: number, sourceHeight: number, rect: CropRect) {
  const bounds = validateCropRect(rect, sourceWidth, sourceHeight);
  if (!bounds || source.length !== sourceWidth * sourceHeight * 4) {
    throw new RangeError("裁切区域或源像素尺寸无效");
  }
  const rowBytes = bounds.width * 4;
  const output = new Uint8ClampedArray(rowBytes * bounds.height);
  for (let row = 0; row < bounds.height; row += 1) {
    const start = ((bounds.y + row) * sourceWidth + bounds.x) * 4;
    output.set(source.subarray(start, start + rowBytes), row * rowBytes);
  }
  return output;
}

/** 对比可见像素的 RGBA 值；双方透明的像素忽略隐藏 RGB。 */
export function compareRgba(actual: Uint8ClampedArray, expected: Uint8ClampedArray, width: number, height: number) {
  const totalPixels = width * height;
  const byteLength = totalPixels * 4;
  if (!Number.isSafeInteger(totalPixels) || totalPixels < 1 || actual.length !== byteLength || expected.length !== byteLength) {
    throw new RangeError("待比较图片的尺寸不一致");
  }
  let changedPixels = 0;
  let errorSum = 0;
  let comparedChannels = 0;
  let maximumError = 0;
  for (let pixel = 0; pixel < totalPixels; pixel += 1) {
    const offset = pixel * 4;
    const actualAlpha = actual[offset + 3];
    const expectedAlpha = expected[offset + 3];
    let pixelChanged = actualAlpha !== expectedAlpha;
    for (let channel = 0; channel < 3; channel += 1) {
      if (actualAlpha === 0 && expectedAlpha === 0) continue;
      const difference = Math.abs(actual[offset + channel] - expected[offset + channel]);
      errorSum += difference;
      comparedChannels += 1;
      maximumError = Math.max(maximumError, difference);
      pixelChanged ||= difference !== 0;
    }
    if (actualAlpha !== expectedAlpha) {
      const difference = Math.abs(actualAlpha - expectedAlpha);
      errorSum += difference;
      comparedChannels += 1;
      maximumError = Math.max(maximumError, difference);
    }
    if (pixelChanged) changedPixels += 1;
  }
  return {
    exact: changedPixels === 0, changedPixels, totalPixels,
    changedPercent: (changedPixels / totalPixels) * 100,
    meanAbsoluteError: comparedChannels ? errorSum / comparedChannels : 0, maximumError,
  };
}

/** 以可撤销笔划将裁切结果中指定像素擦成透明。 */
export function eraseStrokeRgba(source: Uint8ClampedArray, width: number, height: number, points: Array<{ x: number; y: number }>, radius: number) {
  const pixelCount = width * height;
  if (!Number.isSafeInteger(pixelCount) || pixelCount < 1 || source.length !== pixelCount * 4 ||
    !Array.isArray(points) || !Number.isFinite(radius) || radius <= 0 || radius > Math.max(width, height)) {
    throw new RangeError("擦除画布或笔刷参数无效");
  }
  const output = new Uint8ClampedArray(source);
  const dab = (x: number, y: number) => {
    const left = Math.max(0, Math.floor(x - radius));
    const right = Math.min(width - 1, Math.ceil(x + radius));
    const top = Math.max(0, Math.floor(y - radius));
    const bottom = Math.min(height - 1, Math.ceil(y + radius));
    const squaredRadius = radius * radius;
    for (let row = top; row <= bottom; row += 1) for (let column = left; column <= right; column += 1) {
      if ((column - x) ** 2 + (row - y) ** 2 < squaredRadius) {
        output.fill(0, (row * width + column) * 4, (row * width + column + 1) * 4);
      }
    }
  };
  let previous: { x: number; y: number } | undefined;
  for (const point of points) {
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) throw new RangeError("擦除路径包含无效坐标");
    if (!previous) dab(point.x, point.y);
    else {
      const distance = Math.hypot(point.x - previous.x, point.y - previous.y);
      const steps = Math.max(1, Math.ceil(distance / Math.max(1, radius * 0.4)));
      for (let step = 1; step <= steps; step += 1) {
        const fraction = step / steps;
        dab(previous.x + (point.x - previous.x) * fraction, previous.y + (point.y - previous.y) * fraction);
      }
    }
    previous = point;
  }
  return output;
}
