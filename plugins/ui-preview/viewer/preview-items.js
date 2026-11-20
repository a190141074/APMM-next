/* 用途：将目录对象绑定到官方列表项与卡牌详情模板。作者：待填写。修改记录：2026-11-17，补齐官方品质、颜色、富文本和公共背景。 */
(function () {
  "use strict";
  const U = globalThis.APMMPreviewUtils, C = globalThis.APMMPreviewControllers;
  /** 功能：选择模板子树的控制器页。入参：节点、组件、控制器和索引。返回：无。异常：官方索引无效。 */
  function index(nodes, name, controller, value) { for (const n of U.named(nodes,name)) C.selectIndex(n,controller,value); }
  /** 功能：绑定官方卡牌的样式、费用和静态内容。入参：节点、对象、目录、状态及父级上下文。返回：无。异常：官方模板不匹配。 */
  function card(nodes, row, catalog, state, context = []) {
    const config = row.config, type = config.cardType ?? 0;
    index(nodes,"com_CardName","CardType",type); index(nodes,"com_CardIcon","CardType",type);
    index(nodes,"com_CardIcon","Cost",Math.min(6, config.cost ?? 0));
    C.apply(nodes,{},state.page,context);
    const art = state.sfw && config.imageSfw ? config.imageSfw : config.image;
    U.image(nodes,"loader_FrontCard",art); U.image(nodes,"loader_FullCard",art);
    const frame = [...catalog.cardbacks].sort((a,b)=>Number(a.id)-Number(b.id)).find(r => r.config.CardFront)?.config;
    U.image(nodes,"loader_CardFrame",frame?.CardFront);
    for (const node of U.named(nodes,"loader_CardFrame")) node.color=frame?.CardFrontColor??"#ffffffff";
    U.text(nodes,"txt_Name",U.label(row)); U.text(nodes,"txt_CardTips",row.comment ?? "");
    U.text(nodes,"txt_Content",row.description); U.text(nodes,"txt_CardIndex",row.number ?? "");
    U.text(nodes,"txt_CardIndex_2",row.number ?? "");
    for (const n of nodes) if (n.name === "n1" && /异画/.test(n.text?.content ?? "")) n.visible=false;
  }
  /** 功能：绑定单个列表项，不创建与账号有关的拥有状态。入参：实例、类型、对象、目录、状态及附加参数。返回：无。异常：模板数据不完整。 */
  function bind(nodes, kind, row, catalog, state, extra = {}) {
    const root = nodes[0], config = row.config ?? {};
    if (kind === "cardVariants") { globalThis.APMMPreviewCardDetail.variant(nodes,row,state); return; }
    const selected = row.id === String(state.objectId ?? "") || kind === "heroes" && row.id === state.heroId || kind === "skins" && row.id === state.itemId || kind === "monsters" && row.id === state.monsterId || kind === "tabs" && row.id === state.category;
    const button = root.controllers?.find(c => c.name === "button"), page = button?.pages.find(p => p.name === (selected ? "down" : "up"));
    if (page) C.select(root,"button",page.id);
    if (kind === "relics") C.selectIndex(root,"status",selected ? 1 : 0);
    index(nodes,"com_Item","isSelected",selected ? 1 : 0);
    root.preview_native_selected=!!page;
    C.apply(nodes,{},state.page);
    if (kind === "filters") {
      U.text(nodes,"title",U.label(row));root.action={kind:"filter",viewState:{[extra.field]:row.id,dropdown:undefined}};
    } else if (["cards","events","mapEvents"].includes(kind)) {
      card(nodes,row,catalog,state);
      root.action={kind:"select",viewState:{objectId:row.id,modal:kind,detailIds:extra.rows?.map(r=>r.id),altArtId:undefined}};
    } else if (kind === "heroes") {
      const skin = U.row(catalog.skins,row.skins[0]);
      U.image(nodes,"loader_Character",U.skinField(skin?.config,"rolePhoto",state));
      U.text(nodes,"txt_chrname",U.label(row));
      root.action={kind:"select",viewState:{heroId:row.id,subpage:"detail",heroTab:"profile"}};
    } else if (kind === "skins") {
      U.image(nodes,"loader_Skin",U.skinField(config,"characterReady",state)); U.text(nodes,"title",U.label(row));
      index(nodes,"com_Qulity","appearanceType",config.skinAppearanceType ?? 0); C.apply(nodes,{},state.page);
      U.hide(nodes,["graph_Effect"]);
      root.action={kind:"select",viewState:{itemId:row.id}};
    } else if (kind === "skills") {
      C.selectIndex(root,"skillType",config.skillType === 1 ? 0 : 1); C.apply(nodes,{},state.page);
      U.text(nodes,"txt_SkillName",U.label(row)); U.text(nodes,"txt_SkillDesc",row.description);
      U.text(nodes,"txt_CD",config.skillType === 1 ? String(config.round ?? 0) : "");
    } else if (kind === "lands") {
      U.image(nodes,"loader_FrontCard",config.landIcon); U.text(nodes,"txt_Name",U.label(row)); U.text(nodes,"txt_Content",row.description);
      root.action={kind:"select",viewState:{objectId:row.id}};
    } else if (kind === "relics") {
      index(nodes,"loader_Frame","qualityType",config.relicQualityType ?? 0); C.apply(nodes,{},state.page);
      U.image(nodes,"loader_Icon",config.icon); U.text(nodes,"txt_tltle",U.label(row)); U.text(nodes,"txt_Title",U.label(row)); U.text(nodes,"txt_Desc",row.description);
      root.action={kind:"select",viewState:{objectId:row.id}};
    } else if (kind === "maps") {
      U.image(nodes,"loader_Icon",config.mapImage); U.text(nodes,"txt_tltle",U.label(row));
      root.action={kind:"select",viewState:{mapId:row.id,subpage:"detail",mapTab:"all",monsterId:undefined,mapMode:undefined}};
    } else if (kind === "monsters") {
      U.image(nodes,"loader_Profile",row.skin?.profilePhoto); U.text(nodes,"txt_Name",U.label(row));
      root.action={kind:"select",viewState:{monsterId:row.id,mapTab:"monsters"}};
    } else if (kind === "difficulties") {
      U.text(nodes,"title",U.label(row)); root.action={kind:"select",viewState:{difficulty:row.id,difficultyOpen:false}};
    } else if (kind === "mapGroups") {
      U.text(nodes,"txt_Title",U.label(row));U.text(nodes,"txt_Explain",row.description);
      C.selectIndex(root,"GameMode",row.id==="1"?1:row.id==="3"?2:0);C.apply(nodes,{},state.page);
      root.action={kind:"filter",viewState:{mapGroup:row.id}};
    } else if (kind === "modes") {
      U.text(nodes,"txt_Title",U.label(row)); U.text(nodes,"txt_Explain",row.description ?? "");
      root.action={kind:"select",viewState:{mapMode:row.id}};
    } else if (kind === "tabs") {
      U.text(nodes,"title",U.label(row)); root.action={kind:"state",viewState:{category:row.id,objectId:undefined,query:""}};
    } else if (["backgrounds","headshots","cardbacks","dice","effects","mainBackgrounds"].includes(kind)) {
      index(nodes,"com_Item","qualityType",row.item?.qualityType ?? 0); C.apply(nodes,{},state.page);
      U.image(nodes,"loader_Icon",row.previewImage ?? config[row.imageField]);
      root.action={kind:"select",viewState:{objectId:row.id}};
    }

    root.preview_selected=selected; root.preview_label=U.label(row) || row.id; root.preview_object={kind,id:row.id};
    // 官方模板中的拥有、试用、使用中与升级标识不能作为离线账号状态展示。
    U.hide(nodes,["txt_Trial","LV_txt","btn_Collect","txt_itemNum","txt_Num","txt_Count"]);
    for (const n of nodes) if (/^(使用中|已拥有|已展示)$/.test(n.text?.content ?? "")) n.visible=false;
  }
  /** 功能：按可见位置克隆一个官方模板并重写层级标识。入参：列表、行索引及场景。返回：实例节点。异常：模板无效。 */
  function materialize(list, index, scene) {
    const data = list.virtual, prefix = list.id + "/row:" + index;
    const nodes = structuredClone(data.blueprint), old = data.root;
    for (const node of nodes) {
      node.id = node.id.replace(old,prefix);
      node.parent = node.parent === list.id ? list.id : node.parent?.replace(old,prefix);
      node.children = node.children.map(id => id.replace(old,prefix));
      if (node.mask) node.mask.node_id = node.mask.node_id.replace(old,prefix);
      if (node.controller_button?.owner) node.controller_button.owner = node.controller_button.owner.replace(old,prefix);
    }
    bind(nodes,data.kind,data.rows[index],scene.preview_catalog,data.state,data);
    return nodes;
  }
  globalThis.APMMPreviewItems={card,bind,materialize};
})();
