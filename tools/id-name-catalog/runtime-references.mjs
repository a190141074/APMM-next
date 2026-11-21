// 从官方原表的明确资源字段收集运行时槽位引用。
import { records } from "./source.mjs";
import { claimTexture, officialText } from "./runtime-evidence.mjs";

const SKIN_FIELDS = ["landIcon", "character", "sfwCharacter", "characterLevelUp", "profilePhoto", "bust", "sfwBust", "characterReady", "sfwCharacterReady", "characterThin", "sfwCharacterThin", "rolePhoto", "sfwRolePhoto", "inGameCharacter", "inGameCharacterSFW"];
const FASHIONS = [
  ["AccountHeadShots", 9, ["ProfilePicture", "ProfilePictureSFW"]],
  ["AccountBackgrounds", 10, ["AccountBackground", "AccountBackgroundSFW"]],
  ["CardBacks", 14, ["CardFront", "CardBack", "CardPerview"]],
  ["Dices", 11, []], ["Effects", 22, []], ["KVs", 32, ["loadedKey", "loadedKeySFW"]],
];

/** 功能：建立对象的官方中文与可追溯身份。入参：上下文、对象种类、对象编号、文本表及文本编号。返回：引用基础信息。异常：本地化表无效时抛出异常。 */
function owner(context, ownerType, ownerId, textTable, textId) {
  return { ownerType, ownerId: String(ownerId), textTable, textId: textId ?? null, name: officialText(context, textTable, textId) };
}

/** 功能：仅展开指定字段中的字符串与数组，不猜测派生贴图名。入参：上下文、原始记录、字段列表和引用基础信息。返回：无。异常：目录或分类冲突时抛出异常。 */
function fields(context, row, names, reference) {
  for (const field of names) {
    const values = Array.isArray(row[field]) ? row[field] : [row[field]];
    for (const name of values) claimTexture(context, name, { ...reference, field });
  }
}

/** 功能：按立绘配置编号关联角色及怪物，不把皮肤或图名后缀当作角色编号。入参：上下文。返回：皮肤道具编号到拥有者引用的映射。异常：配置字段非数组或目录冲突时抛出异常。 */
function collectCharacters(context) {
  const owners = new Map();
  for (const [table, strings] of [["Character", "STRCharacter"], ["Monster", "STRMonster"]]) {
    for (const row of records(context.source.tables[table])) {
      const reference = owner(context, table, row.id, strings, row.nameID);
      const key = String(row.standingPainting);
      if (row.standingPainting !== undefined) owners.set(key, [...(owners.get(key) || []), reference]);
      fields(context, row, ["landTex", "characterMap"], { ...reference, table: table + ".Infos", rowId: row.id });
    }
  }
  const skinItems = new Map();
  for (const painting of records(context.source.tables.Skin, "StandingPaintings")) {
    for (const skin of records(painting, "skinStandingPaintingConfigureItems")) {
      for (const reference of owners.get(String(painting.id)) || []) {
        const ref = { ...reference, table: "Skin.StandingPaintings", rowId: painting.id, skinItemId: skin.itemID ?? null };
        fields(context, skin, SKIN_FIELDS, ref);
        if (skin.itemID !== undefined) skinItems.set(String(skin.itemID), [...(skinItems.get(String(skin.itemID)) || []), ref]);
      }
    }
  }
  return { skinItems, characters: new Map(records(context.source.tables.Character).map((row) => [String(row.id), row])) };
}

/** 功能：收集普通卡面及异画的原始资源字段并保留共享关系。入参：上下文。返回：异画业务编号集合。异常：官方数组或本地化数据无效时抛出异常。 */
function collectCards(context) {
  for (const [table, field, strings] of [["Card", "Infos", "STRCard"], ["Event", "Infos", "STREvent"], ["MapEvent", "MapEventCards", "STRMapEvent"]]) {
    for (const row of records(context.source.tables[table], field)) {
      fields(context, row, ["image", "imageSFW", "image_sfw", "sfwImage"], {
        ...owner(context, table, row.id, strings, row.nameID), table: table + "." + field, rowId: row.id,
      });
    }
  }
  const cards = new Map(records(context.source.tables.Card).map((row) => [String(row.id), row]));
  const altArts = new Set();
  for (const row of records(context.source.tables.Card, "AltArts")) {
    for (const art of records(row, "cardAltArtConfigureItems")) {
      altArts.add(String(art.altArtId));
      const reference = { ...owner(context, "AltArt", art.altArtId, "STRCard", cards.get(String(row.cardId))?.nameID),
        table: "Card.AltArts", rowId: row.cardId, altArtId: art.altArtId, cardId: row.cardId };
      fields(context, art, ["AccountBackground", "AccountBackgroundSFW", "AccountBackground_sfw", "CardFront"], reference);
    }
  }
  return altArts;
}

/** 功能：收集功能地块、地图与筹码的直接纹理引用。入参：上下文。返回：无。异常：表结构或引用冲突时抛出异常。 */
function collectWorld(context) {
  for (const [table, idField, nameField, strings, textureFields] of [
    ["Land", "landType", "nameID", "STRLand", ["landIcon"]],
    ["Map", "id", "mapName", "STRMap", ["mapImage", "mapSceneImage"]],
    ["Relic", "id", "nameID", "STRRelic", ["icon"]],
  ]) {
    for (const row of records(context.source.tables[table])) fields(context, row, textureFields, {
      ...owner(context, table, row[idField], strings, row[nameField]), table: table + ".Infos", rowId: row[idField],
    });
  }
}

/** 功能：使用外观分类与道具子表引用连接名称及图标，拒绝通过数字相似度建立关系。入参：上下文、角色皮肤索引和异画编号集合。返回：无。异常：官方数组或本地化表无效时抛出异常。 */
function collectFashion(context, characterLinks, altArts) {
  const items = records(context.source.tables.Item);
  const linkedItems = new Set();
  for (const [group, itemType, textureFields] of FASHIONS) {
    for (const fashion of records(context.source.tables.Fashion, group)) {
      const matches = items.filter((item) => item.itemType === itemType && String(item.subMeterID) === String(fashion.id));
      const refs = matches.length ? matches.map((item) => owner(context, "Fashion." + group, fashion.id, "STRItem", item.nameID)) : [
        { ownerType: "Fashion." + group, ownerId: String(fashion.id), textTable: "STRItem", textId: null, name: "" },
      ];
      for (const reference of refs) fields(context, fashion, textureFields, { ...reference, table: "Fashion." + group, rowId: fashion.id });
      for (const item of matches) {
        linkedItems.add(item);
        fields(context, item, ["icon", "icon_sfw", "iconSFW"], {
          ...owner(context, "Fashion." + group, fashion.id, "STRItem", item.nameID),
          table: "Item.Infos", rowId: item.id, fashionGroup: group, fashionId: fashion.id,
        });
      }
    }
  }
  for (const item of items) {
    if (linkedItems.has(item)) continue;
    let references = characterLinks.skinItems.get(String(item.id)) || [];
    const character = item.itemType === 2 ? characterLinks.characters.get(String(item.subMeterID)) : null;
    if (character) references = [owner(context, "Character", character.id, "STRCharacter", character.nameID)];
    if (item.itemType === 33 && altArts.has(String(item.subMeterID))) references = [owner(context, "AltArt", item.subMeterID, "STRItem", item.nameID)];
    // 同一图标可能被礼包或重复道具借用，因此其他明确引用也进入共享冲突判断。
    if (!references.length) references = [owner(context, "Item", item.id, "STRItem", item.nameID)];
    for (const reference of references) fields(context, item, ["icon", "icon_sfw", "iconSFW"], { ...reference, table: "Item.Infos", rowId: item.id });
  }
}

/** 功能：从当前官方原表按模块收集全部已建模纹理引用。入参：同步上下文。返回：同一上下文。异常：官方字段结构、文本或分类无效时抛出异常。 */
export function collectRuntimeReferences(context) {
  const characterLinks = collectCharacters(context);
  const altArts = collectCards(context);
  collectWorld(context);
  collectFashion(context, characterLinks, altArts);
  return context;
}
