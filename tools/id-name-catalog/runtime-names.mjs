// 按官方业务对象及直接卡面引用补全运行时名称字典。
import { records } from "./source.mjs";
import { officialText, resolveClaim } from "./runtime-evidence.mjs";

const CARD_PREFIXES = {
  hand_card: "UT_HandCard_", event_card: "UT_Event_", map_event: "UT_MapEvent_",
  hand_card_alt_art: "UT_IAltArt_", hand_card_alt_art_icon: "UT_Item_AltArt_",
  hand_card_alt_art_front: "UT_AltArt_CardFront_",
};

/** 功能：只填充缺少的非空中文字段并保持已有人工数据。入参：目标对象、字段及候选文本。返回：是否修改。异常：无。 */
function fill(target, key, value) {
  if (!value || target[key]) return false;
  target[key] = value;
  return true;
}

/** 功能：按官方角色、怪物和筹码对象补全名称映射。入参：上下文及配置副本。返回：每类新增中文名称数量。异常：官方数据结构无效时抛出异常。 */
function entityNames(context, config) {
  const counts = { addedHeroNames: 0, addedMonsterNames: 0, addedChipNames: 0 };
  for (const [table, strings, target, counter] of [
    ["Character", "STRCharacter", config.heroes, "addedHeroNames"],
    ["Monster", "STRMonster", config.monsters, "addedMonsterNames"],
    ["Relic", "STRRelic", config.chips, "addedChipNames"],
  ]) {
    for (const row of records(context.source.tables[table])) {
      const id = String(row.id);
      const name = officialText(context, strings, row.nameID);
      const existing = target[id] || (table === "Relic" ? { cn: "", aliases: [] } : { cn: "", en: "", titleCn: "", titleEn: "" });
      if (fill(existing, "cn", name)) counts[counter] += 1;
      if (table !== "Relic") fill(existing, "titleCn", officialText(context, strings, row.nickID));
      if (!target[id]) existing.source = table + ".Infos→" + strings;
      target[id] = existing;
    }
  }
  return counts;
}

/** 功能：将唯一且有纹理证据的卡面名写入对应完整槽位编号。入参：上下文与卡名字典。返回：各卡面分类新增数。异常：无。 */
function cardNames(context, cards) {
  const added = Object.fromEntries(Object.keys(CARD_PREFIXES).map((section) => [section, 0]));
  for (const claim of context.claims.values()) {
    const section = claim.section.key;
    const prefix = CARD_PREFIXES[section];
    if (!prefix) continue;
    const resolved = resolveClaim(claim);
    if (!resolved.nameKnown) continue;
    const id = claim.canonical.slice(prefix.length).replace(/_sfw$/, "");
    if (!/^\d+$/.test(id)) continue;
    cards[section] ||= {};
    if (fill(cards[section], id, resolved.name)) added[section] += 1;
  }
  return { addedHandCardNames: added.hand_card, addedEventCardNames: added.event_card,
    addedMapEventNames: added.map_event, addedAltArtNames: added.hand_card_alt_art + added.hand_card_alt_art_icon + added.hand_card_alt_art_front };
}

/** 功能：补全当前配置副本中的名称字典。入参：已收集引用的上下文和配置副本。返回：兼容原同步器的增补计数。异常：官方结构或本地化文本无效时抛出异常。 */
export function patchRuntimeNames(context, config) {
  return { ...entityNames(context, config), ...cardNames(context, config.cards) };
}
