// 装扮板块只组织浏览入口；资源分类、槽位与候选对象保持原样。
import type { ResourceRecord } from "../ipc/generated/ResourceRecord";

export const cosmeticBoards = [
  { key: "lands", label: "地块", category: "lands" },
  { key: "dice", label: "骰子", category: "dice" },
  { key: "items", label: "道具", category: "items" },
  { key: "chips", label: "筹码", category: "chips" },
  { key: "cursors", label: "鼠标", category: "cursors" },
  { key: "maps", label: "地图与事件", category: "maps" },
  {
    key: "portraits",
    label: "头像",
    category: "cosmetics",
    sections: ["account_headshot", "account_headshot_icon"],
  },
  {
    key: "profile-backgrounds",
    label: "名片与背景",
    category: "cosmetics",
    sections: [
      "account_background",
      "fashion_background",
      "fashion_background_icon",
    ],
  },
  {
    key: "card-appearance",
    label: "卡牌外观",
    category: "cosmetics",
    sections: ["card_back", "card_back_icon", "card_front"],
  },
  {
    key: "lobby-effects",
    label: "主页与特效",
    category: "cosmetics",
    sections: ["main_background_icon", "kill_effect_icon"],
  },
  {
    key: "gacha-themes",
    label: "抽卡主题",
    category: "cosmetics",
    sections: ["gacha_theme"],
  },
  {
    key: "activities-store",
    label: "活动与商店",
    category: "cosmetics",
    sections: ["banner", "product_recommendation", "activity", "store"],
  },
  { key: "other-cosmetics", label: "其他装扮", category: "cosmetics" },
] as const;

export type CosmeticBoard = (typeof cosmeticBoards)[number];
export type CosmeticBoardKey = CosmeticBoard["key"];

export function isCosmeticBoardKey(value: unknown): value is CosmeticBoardKey {
  return cosmeticBoards.some((board) => board.key === value);
}

export function isCosmeticCategory(category: string) {
  return cosmeticBoards.some((board) => board.category === category);
}

/** 按实际分类和部位定位唯一板块，未知装扮进入兜底入口。 */
export function boardForResource(
  row: ResourceRecord,
): CosmeticBoard | undefined {
  if (row.category !== "cosmetics")
    return cosmeticBoards.find((board) => board.category === row.category);
  return (
    cosmeticBoards.find(
      (board) =>
        "sections" in board &&
        (board.sections as readonly string[]).includes(row.section),
    ) || cosmeticBoards.find((board) => board.key === "other-cosmetics")
  );
}

/** 筛选只保留原对象，不改分类或裁剪地块、鼠标的配对资源。 */
export function resourcesForBoard(
  rows: readonly ResourceRecord[],
  key: CosmeticBoardKey,
): ResourceRecord[] {
  return rows.filter((row) => boardForResource(row)?.key === key);
}

/** 本机快捷偏好仅接受已知稳定标识，保留首次出现的顺序。 */
export function normalizeCosmeticShortcuts(value: unknown): CosmeticBoardKey[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter(isCosmeticBoardKey))];
}

export function readCosmeticShortcuts(
  value: string | null,
): CosmeticBoardKey[] {
  try {
    return normalizeCosmeticShortcuts(JSON.parse(value || "null"));
  } catch {
    return [];
  }
}

/** 新增或移动同一快捷项；投到自身前方不改变顺序。 */
export function moveCosmeticShortcut(
  shortcuts: readonly CosmeticBoardKey[],
  key: CosmeticBoardKey,
  before?: CosmeticBoardKey,
): CosmeticBoardKey[] {
  const current = normalizeCosmeticShortcuts(shortcuts);
  if (!isCosmeticBoardKey(key) || key === before) return current;
  const next = current.filter((item) => item !== key);
  const index = before ? next.indexOf(before) : -1;
  next.splice(index < 0 ? next.length : index, 0, key);
  return next;
}
