/* 用途：绑定完整官方图鉴层级、地图关联及卡牌详情。作者：待填写。修改记录：2026-11-16，补齐官方分类与地图浏览。 */
(function () {
  "use strict";
  const U=globalThis.APMMPreviewUtils,C=globalThis.APMMPreviewControllers;
  /** 功能：设置分类与地图页签控制器。入参：场景及路由。返回：无。异常：官方控制器页缺失。 */
  function controllers(scene,state) {
    const nodes=scene.nodes;
    const detail=nodes.find(n=>n.id==="card-detail");
    if(detail) C.select(detail,"state",state.modal==="cards"?"1":"0");
    C.select(nodes[0],"label",{home:"8",cards:"0",events:"6",lands:"2",relics:"5",maps:"3"}[state.category] ?? "8");
    C.select(U.one(nodes,"com_Map"),"State",state.subpage==="detail"?"1":"0");
    C.select(U.one(nodes,"Com_main"),"tab",{all:"0",monsters:"1",relics:"2",cards:"3",lands:"4",events:"5"}[state.mapTab] ?? "0");
    const tab=U.one(nodes,"com_TabMap");
    C.select(tab,"tab",{relics:"0",cards:"1",lands:"2",events:"3"}[state.mapTab] ?? "0");
    C.select(tab,"Iscom",state.group==="common"?"1":"0");
    const map=U.row(scene.preview_catalog.maps,state.mapId),pool=map?.modes[state.mapMode]??{};
    const selected=state.mapTab==="lands"?map?.lands:pool[state.mapTab];
    C.selectIndex(tab,"HaveExclusive",selected?.exclusive?.length?0:1);
    C.selectIndex(U.one(nodes,"Com_main"),"type",map?.modesDisplay?.[state.mapMode]??0);
  }
  /** 功能：按照官方卡牌和遗物筛选定义过滤。入参：目录、分类和状态。返回：有序名单。异常：无。 */
  function filtered(catalog,kind,state) {
    let rows=U.filter(catalog[kind] ?? [],state);
    if(kind==="cards") {
      if(String(state.filter)==="1")rows=rows.filter(r=>catalog.altArts.some(a=>String(a.cardId)===r.id));
      if(String(state.filter)==="2")rows=[];
      if(String(state.filter)==="3")rows=rows.filter(r=>r.config.isDedicated);
    }
    if(kind==="relics" && !["all","0",undefined].includes(state.filter)) {
      const key=Number(state.filter);
      rows=rows.filter(r=>key===6 ? (r.config.mapLimit?.length??0)>0 : !(r.config.mapLimit?.length) && (r.config.keyWordType??0)===key-1);
    }
    return rows;
  }
  /** 功能：绑定官方怪物详情与指定难度属性。入参：场景、地图和状态。返回：无。异常：关联配置缺失。 */
  function monster(scene,map,state) {
    const nodes=scene.nodes,catalog=scene.preview_catalog;
    const items=map.monsters.map(id=>U.row(catalog.monsters,id)).filter(Boolean);
    const root=nodes.find(n=>n.name==="monster"), scope=root ?? U.one(nodes,"Com_LibraryFile")?.parent;
    const row=U.row(items,state.monsterId) ?? items[0];
    const lists=U.named(nodes,"list_Items");
    for(const listing of lists) U.list(scene,listing,items,"monsters",state);
    if(!row)return;
    const config=row.attributes.find(a=>String(a.index??0)===String(state.difficulty??0)) ?? row.config;
    const art=row.skin?.character;
    U.image(nodes,"loader_Skin_Image",art,undefined,catalog.offsets[art]??[0,0]);
    U.text(nodes,"txt_CharacterName",row.name); U.text(nodes,"txt_CharacterNick",row.nickname);
    U.text(nodes,"txt_Stroy",row.description); U.text(nodes,"txt_Mechanism",row.mechanism);
    for(const [name,key] of [["txt_HP","blood"],["txt_ATK","attack"],["txt_DEF","defense"],["txt_Gold","gold"]]) U.text(nodes,name,config[key]??row.config[key]??"");
    const ids=[config.pveActiveSkill??row.config.activeSkill,...(config.pvePassiveSkills??row.config.passiveSkills??[])];
    U.list(scene,U.one(nodes,"list_Skills"),ids.map(id=>U.row(catalog.skills,id)).filter(Boolean),"skills",state);
    const diffs=catalog.difficulties.filter(d=>row.attributes.some(a=>String(a.index??0)===d.id));
    U.list(scene,U.one(nodes,"list_Difficulty"),diffs,"difficulties",state);
  }
  /** 功能：绑定当前地图实际关联内容。入参：场景和查看状态。返回：无。异常：必要关联不存在。 */
  function mapDetail(scene,state) {
    const nodes=scene.nodes,catalog=scene.preview_catalog,map=U.row(catalog.maps,state.mapId)??catalog.maps[0];
    if(!map)return;
    const modes=Object.keys(map.modes), mode=modes.includes(state.mapMode)?state.mapMode:modes[0];
    const mapIds=catalog.mapGroups.find(g=>g.id===state.mapGroup)?.maps??[];
    for(const [name,step] of [["next_btn",1],["last_btn",-1]]){const button=U.one(nodes,name);if(button&&mapIds.length>1)button.action={kind:"select",viewState:{mapId:mapIds[(mapIds.indexOf(map.id)+step+mapIds.length)%mapIds.length]}};}

    U.text(nodes,"text_title",map.name);
    const title=nodes.find(n=>n.name==="title" && n.id.includes("/0:n56_pj0z/7:")); if(title?.text)title.text.content=map.description;
    U.image(nodes,"loader_Detail",map.config.mapSceneImage);
    monster(scene,map,state);
    U.list(scene,U.one(nodes,"list_Eventcard"),map.mapEvents.map(id=>U.row(catalog.mapEvents,id)).filter(Boolean),"mapEvents",state);
    const tab=U.one(nodes,"com_TabMap"), pool=map.modes[mode]??{};
    for(const kind of ["cards","relics","lands"]) {
      const source=kind==="lands"?map.lands:pool[kind];
      const ids=source?.[state.group]??[];
      const rows=ids.map(id=>U.row(kind==="lands"?catalog.mapLands:catalog[kind],id)).filter(Boolean);
      U.list(scene,U.one(nodes,"list_"+kind[0].toUpperCase()+kind.slice(1),tab),U.filter(rows,state),kind,state);
    }
    if(state.mapTab==="events") {
      const ids=pool.events?.[state.group]??[];
      U.list(scene,U.one(nodes,"list_Cards",tab),ids.map(id=>U.row(catalog.events,id)).filter(Boolean),"events",state);
      const list=U.one(nodes,"list_Cards",tab); if(list)list.visible=true;
    }
    const has=map.monsters.length>0, relics=(pool.relics?.exclusive.length??0)+(pool.relics?.common.length??0)>0;
    scene.preview_notice="地图："+map.name+"；当前模式："+(U.row(catalog.modes,mode)?.name??"无")+"。怪物与物品来自该地图的官方关联。";
    if(!has && state.mapTab==="monsters")scene.preview_notice+="此地图没有官方图鉴怪物。";
  }
  /** 功能：绑定完整图鉴目录并保留官方分类首页。入参：场景与状态。返回：无。异常：必要模板不存在。 */
  function bind(scene,state) {
    const nodes=scene.nodes,catalog=scene.preview_catalog;
    for(const [name,category] of [["Btn_Code","cards"],["Btn_Event","events"],["Btn_Land","lands"],["Btn_Relic","relics"],["Btn_Map","maps"]]){const button=U.one(nodes,name);if(button)button.action={kind:"state",viewState:{category,subpage:"list",query:"",filter:"all",modeFilter:"all"}};}
    const cards=U.one(nodes,"com_Cords"),kind=state.category==="events"?"events":"cards";
    if(state.category==="events" && cards) cards.visible=true;
    U.list(scene,U.one(nodes,"list_Cards",cards),filtered(catalog,kind,state),kind,state);
    U.list(scene,U.one(nodes,"list_Lands",U.one(nodes,"com_Lands")),filtered(catalog,"lands",state),"lands",state);
    U.list(scene,U.one(nodes,"list_Relics",U.one(nodes,"com_Relic")),filtered(catalog,"relics",state),"relics",state);
    U.list(scene,U.one(nodes,"list_GameMode"),catalog.mapGroups,"mapGroups",state);
    const maps=state.mapGroup && state.mapGroup!=="all"?catalog.maps.filter(m=>catalog.mapGroups.find(g=>g.id===state.mapGroup)?.maps.includes(m.id)):catalog.maps;
    U.list(scene,U.one(nodes,"list_Maps"),U.filter(maps,state),"maps",state);
    if(state.category==="maps" && state.subpage==="detail") mapDetail(scene,state);
    globalThis.APMMPreviewCardDetail.bind(scene,state);
    if(state.category==="cards" && String(state.filter)==="2")scene.preview_notice="“已解锁异画”依赖账号数据，本查看器未读取账号，不能判断解锁名单。";
  }
  globalThis.APMMPreviewGallery={controllers,bind,filtered};
})();
