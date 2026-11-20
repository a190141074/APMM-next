/* 用途：规范化只读路由并提供统一状态转换。作者：待填写。修改记录：2026-11-17，增加完整目录与旧状态迁移。 */
(function () {
  "use strict";
  /** 功能：选择名单中有效的标识。入参：名单和候选值。返回：有效标识或空。异常：无。 */
  function existing(rows,id) { return rows?.find(r=>r.id===String(id))?.id ?? rows?.[0]?.id; }
  /** 功能：将旧字段迁移为明确路由并检查所属关系。入参：页面、状态和官方目录。返回：独立状态。异常：无。 */
  function normalize(page,value={},catalog={}) {
    const state={category:"home",subpage:"list",heroTab:"profile",mapTab:"all",group:"exclusive",query:"",filter:"all",...structuredClone(value),page};
    state.controllers??={}; state.scroll??={};
    if(value.subpage===undefined && value.detail===true)state.subpage="detail";
    if(state.canonical) {
      for(const category of ["cards","events","lands","relics","maps","backgrounds","headshots","cardbacks","dice","effects","mainBackgrounds"]) {
        const row=catalog[category]?.find(r=>Object.values(r.config).includes(state.canonical)||r.previewImage===state.canonical);
        if(row){state.category=category;state.objectId=row.id;state.sfw=Object.entries(row.config).some(([key,slot])=>slot===state.canonical&&key.toLowerCase().includes("sfw"));
          if(page==="AccountInfo"&&category==="backgrounds")state.backgroundId=row.id;
          if(page==="AccountInfo"&&category==="headshots")state.headshotId=row.id;
          if(category==="maps"){state.mapId=row.id;state.subpage="detail";}
          if(["cards","events"].includes(category))state.modal=category;}
      }
      const monster=catalog.monsters?.find(r=>Object.values(r.skin??{}).includes(state.canonical));
      if(monster){const map=catalog.maps?.find(r=>r.monsters.includes(monster.id));if(map){state.category="maps";state.subpage="detail";state.mapId=map.id;state.monsterId=monster.id;state.mapTab="monsters";}}
      const skin=catalog.skins?.find(r=>Object.values(r.config).includes(state.canonical));
      if(skin){state.heroId=skin.heroId;state.itemId=skin.id;state.sfw=Object.entries(skin.config).some(([key,slot])=>slot===state.canonical&&key.startsWith("sfw"));
        const field=Object.entries(skin.config).find(([,slot])=>slot===state.canonical)?.[0]??"";
        state.subpage=/rolePhoto/i.test(field)?"list":"detail";state.heroTab=/characterReady/i.test(field)?"skins":"profile";}
    }
    if(page==="Hero"||page==="AccountInfo") {
      state.heroId=existing(catalog.heroes,state.heroId);
      const hero=catalog.heroes?.find(r=>r.id===state.heroId);
      if(!hero?.skins.includes(String(state.itemId)))state.itemId=hero?.skins[0];
    }
    if(page==="Fashion") {
      if(!["backgrounds","headshots","cardbacks","dice","effects","mainBackgrounds"].includes(state.category)||!Array.isArray(catalog[state.category]))state.category="backgrounds";
      state.objectId=existing(catalog[state.category],state.objectId);
    }
    if(page==="NewGameLibrary" && state.category==="maps") {
      if(!catalog.mapGroups?.some(g=>g.id===state.mapGroup))state.mapGroup=catalog.mapGroups?.[0]?.id;
      state.mapId=existing(catalog.maps,state.mapId);
      const map=catalog.maps?.find(r=>r.id===state.mapId);
      if(map){
        if(!Object.hasOwn(map.modes,state.mapMode??""))state.mapMode=map.defaultMode??Object.keys(map.modes)[0];
        const pool=state.mapTab==="lands"?map.lands:map.modes[state.mapMode]?.[state.mapTab];
        if(pool&&!pool.exclusive?.length)state.group="common";
        if(!map.monsters.includes(state.monsterId))state.monsterId=map.monsters[0];
      }
    }
    state.detail=state.subpage==="detail";
    return state;
  }
  /** 功能：执行查看操作，不产生文件或账号写入。入参：路由、操作和目录。返回：下一路由。异常：未知操作。 */
  function transition(state,action,catalog) {
    if(action.kind==="page") {
      const legacy=action.targetKind ? {category:{Card:"cards",Event:"events",AccountBackground:"backgrounds",Skin:"home"}[action.targetKind]} : {};
      return normalize(action.page,{...legacy,...action.viewState},catalog);
    }
    const next=structuredClone(state); delete next.canonical;
    if(action.kind!=="state")next.dropdown=undefined;
    if(action.kind==="controller") {
      next.controllers[action.owner+":"+action.index]=action.page;
      Object.assign(next,action.route??{});
      if(action.route?.mapTab&&action.route.mapTab!==state.mapTab)next.group="exclusive";
      if(action.route?.category){next.subpage="list";next.modal=undefined;next.query="";next.filter="all";next.modeFilter="all";}
    }else if(["state","select","filter"].includes(action.kind)) {
      Object.assign(next,action.viewState??{});
      if(action.viewState?.heroId && action.viewState.heroId!==state.heroId)next.itemId=undefined;
      if(action.viewState?.mapId && action.viewState.mapId!==state.mapId){next.monsterId=undefined;next.mapMode=undefined;next.mapTab="all";}
      if(action.viewState?.category!==undefined)next.controllers={};
      if(action.viewState?.detail!==undefined && action.viewState?.subpage===undefined)next.subpage=action.viewState.detail?"detail":"list";
    }else if(action.kind==="close")next.modal=undefined;
    else throw Error("不支持的只读操作："+action.kind);
    next.detail=next.subpage==="detail";
    return normalize(next.page,next,catalog);
  }
  /** 功能：解析逐层返回的目标。入参：当前状态。返回：父层状态。异常：无。 */
  function parent(state) {
    if(state.dropdown)return {...state,dropdown:undefined};
    if(state.modal)return {...state,modal:undefined};
    if(state.page==="Hero" && state.subpage==="detail")return {...state,subpage:"list",detail:false};
    if(state.page==="NewGameLibrary") {
      if(state.subpage==="detail")return {...state,subpage:"list",detail:false,modal:undefined,controllers:{}};
      if(state.category!=="home")return {...state,category:"home",controllers:{},query:"",filter:"all"};
    }
    return {page:"Home"};
  }
  /** 功能：计算可恢复的页面层级身份，排除筛选与画布位置。入参：状态。返回：稳定键。异常：无。 */
  function routeKey(state) { return [state.page,state.category??"home",state.subpage??"list",state.modal?"modal":""].join("/"); }
  globalThis.APMMPreviewState={normalize,transition,parent,routeKey};
})();
