/* 用途：组合共用页面绑定与官方控制器，保持基础场景契约。作者：待填写。修改记录：2026-11-17，新增完整目录绑定入口。 */
(function () {
  "use strict";
  /** 功能：将不可变模板与查看状态组合为当前场景。入参：基础场景及状态。返回：绑定后的场景。异常：能力版本不支持或目录缺失。 */
  function bind(template,value={}) {
    if(template.preview_data_version!==2)return template;
    if(template.preview_catalog?.version!==2)throw Error("完整目录版本不受支持。");
    const state=globalThis.APMMPreviewState.normalize(template.preview_page,value,template.preview_catalog);
    const scene={...template,nodes:structuredClone(template.nodes)}, nodes=scene.nodes;
    scene.view_state=state;
    for(const node of nodes)for(const [index,controller] of (node.controllers??[]).entries()) {
      const page=state.controllers?.[node.id+":"+index];
      if(controller.pages.some(p=>p.id===page))controller.selected=page;
    }
    if(state.page==="NewGameLibrary"){globalThis.APMMPreviewGallery.controllers(scene,state);globalThis.APMMPreviewControls.controllers(scene,state);}
    else if(state.page==="Fashion") globalThis.APMMPreviewFashion.controllers(scene,state);
    else globalThis.APMMPreviewCharacters.controllers(scene,state);
    globalThis.APMMPreviewControllers.apply(nodes,{},state.page);
    if(state.page==="Hero")globalThis.APMMPreviewCharacters.hero(scene,state);
    if(state.page==="Fashion")globalThis.APMMPreviewFashion.bind(scene,state);
    if(state.page==="AccountInfo")globalThis.APMMPreviewCharacters.account(scene,state);
    if(state.page==="NewGameLibrary")globalThis.APMMPreviewGallery.bind(scene,state);
    globalThis.APMMPreviewControls.bind(scene,state);
    if(state.page!=="Home")globalThis.APMMPreviewUtils.prune(scene);
    scene.view_label=[{Home:"主菜单",Hero:"角色",Fashion:"装扮",AccountInfo:"名片",NewGameLibrary:"图鉴"}[state.page],state.category!=="home"?({cards:"手牌",events:"事件",lands:"地块",relics:"遗物",maps:"地图",skins:"皮肤",backgrounds:"背景",headshots:"头像",cardbacks:"卡背",dice:"骰子",effects:"终结特效",mainBackgrounds:"主页背景"}[state.category]??""):"",state.subpage==="detail"?"详情":""].filter(Boolean).join(" · ");
    return scene;
  }
  globalThis.APMMPreviewBind={bind};
})();
