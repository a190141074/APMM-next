// 快捷入口属于本机界面偏好，不写资源库、预设或游戏目录。
import { useCallback, useState } from "react";
import {
  moveCosmeticShortcut,
  readCosmeticShortcuts,
  type CosmeticBoardKey,
} from "../core/domain/cosmeticBoards";

export const cosmeticShortcutsStorageKey = "apmm.cosmetic-shortcuts";

function loadShortcuts() {
  try {
    return readCosmeticShortcuts(
      localStorage.getItem(cosmeticShortcutsStorageKey),
    );
  } catch {
    return [];
  }
}

export function useCosmeticShortcuts() {
  const [shortcuts, setShortcuts] = useState<CosmeticBoardKey[]>(loadShortcuts);
  const save = useCallback(
    (update: (current: CosmeticBoardKey[]) => CosmeticBoardKey[]) => {
      setShortcuts((current) => {
        const next = update(current);
        try {
          localStorage.setItem(
            cosmeticShortcutsStorageKey,
            JSON.stringify(next),
          );
        } catch {
          // 浏览器禁用本地存储时仍保留本次会话的快捷入口。
        }
        return next;
      });
    },
    [],
  );
  const pin = useCallback(
    (key: CosmeticBoardKey, before?: CosmeticBoardKey) => {
      save((current) => moveCosmeticShortcut(current, key, before));
    },
    [save],
  );
  const remove = useCallback(
    (key: CosmeticBoardKey) => {
      save((current) => current.filter((item) => item !== key));
    },
    [save],
  );
  return { shortcuts, pin, remove };
}
