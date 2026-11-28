// 大分类共用同一图标映射，侧栏另加快捷角标以区分固定入口。
import {
  Dice5,
  Gem,
  IdCard,
  Layers3,
  Map,
  MapPin,
  MousePointer2,
  Package,
  Shapes,
  Sparkles,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import type { CosmeticBoardKey } from "../../core/domain/cosmeticBoards";

export const cosmeticIcons: Record<CosmeticBoardKey, LucideIcon> = {
  lands: Map,
  dice: Dice5,
  items: Package,
  chips: Gem,
  cursors: MousePointer2,
  maps: MapPin,
  portraits: UserRound,
  "profile-backgrounds": IdCard,
  "card-appearance": Layers3,
  "lobby-effects": Sparkles,
  "gacha-themes": Sparkles,
  "activities-store": Package,
  "other-cosmetics": Shapes,
};
