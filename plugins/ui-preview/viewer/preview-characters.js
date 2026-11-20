/* 用途：绑定角色、皮肤、装扮和名片的官方页面。作者：待填写。修改记录：2026-11-17，补齐完整角色及关联皮肤。 */
(function () {
  "use strict";
  const U=globalThis.APMMPreviewUtils, C=globalThis.APMMPreviewControllers;
  /** 功能：选择页面对应的官方控制器。入参：场景与规范路由。返回：无。异常：官方模板不匹配。 */
  function controllers(scene,state) {
    const nodes=scene.nodes, root=nodes.find(node=>node.id==="root");
    if (state.page === "Hero") {
      C.select(root,"MaterialType",{profile:"0",bond:"3",skins:"4",emoji:"5"}[state.heroTab] ?? "0");
      C.select(root,"tab",state.subpage === "detail" ? "1":"0"); C.select(root,"standingPaintType","0");
      C.select(U.one(nodes,"com_File"),"tab",state.fileTab ?? "0");
    }
  }
  /** 功能：绑定角色立绘及资料，保持官方几何和偏移。入参：场景与路由。返回：无。异常：角色或皮肤关联缺失。 */
  function hero(scene,state) {
    const nodes=scene.nodes, catalog=scene.preview_catalog, row=U.row(catalog.heroes,state.heroId), skin=U.row(catalog.skins,state.itemId);
    if (!row || !skin) throw Error("官方角色或关联皮肤缺失：" + state.heroId + "/" + state.itemId);
    const art=U.skinField(skin.config,"character",state);
    U.image(nodes,"loader_Skin_Image",art,undefined,catalog.offsets[art] ?? [0,0]);
    U.text(nodes,"txt_Name",U.label(row)); U.text(nodes,"txt_Nick",row.nickname);
    U.text(nodes,"txt_CharaterName",U.label(row)); U.text(nodes,"txt_CharaterNick",row.nickname);
    U.text(nodes,"txt_CharacterName",U.label(row)); U.text(nodes,"txt_NickName",row.nickname);
    for (const [name,key] of [["txt_HP","blood"],["txt_ATK","attack"],["txt_DEF","defense"]]) U.text(nodes,name,row.config[key] ?? 0);
    const file=U.one(nodes,"com_File"), biography=nodes.find(n=>n.name==="title" && n.id.includes("/10:n151_bfwl/"));
    if (biography?.text) biography.text.content=row.description;
    U.list(scene,U.one(nodes,"list_Hero"),U.filter(catalog.heroes,state),"heroes",state);
    U.list(scene,U.one(nodes,"list_StandingPainting"),row.skins.map(id=>U.row(catalog.skins,id)),"skins",state);
    const ids=[row.config.activeSkill,...(row.config.passiveSkills ?? [])];
    U.list(scene,U.one(nodes,"list_Skills",file),ids.map(id=>U.row(catalog.skills,id)).filter(Boolean),"skills",state);
    U.text(nodes,"txt_CharacterProgress","官方角色："+catalog.heroes.length+"；账号拥有状态未读取");
    U.text(nodes,"txt_SkinProgress","关联皮肤："+row.skins.length+"；仅切换预览",U.one(nodes,"com_Skin"));
    const detail=U.one(nodes,"btn_Detail"); if(detail)detail.action={kind:"state",viewState:{subpage:"detail"}};
    for(const [name,step] of [["btn_prePage",-1],["btn_nextPage",1]]) {
      const n=U.one(nodes,name), at=catalog.heroes.indexOf(row);
      if(n)n.action={kind:"select",viewState:{heroId:catalog.heroes[(at+step+catalog.heroes.length)%catalog.heroes.length].id}};
    }
    U.hide(nodes,["txt_level","txt_CollectTip","btn_Collect","com_HeroSort","Btn_sort"]);
    if(state.heroTab==="bond" || state.heroTab==="emoji" || ["1","2"].includes(state.fileTab)) scene.preview_notice="此页所需的账号进度或运行时内容未读取，购买、赠送、升级和领取不模拟。";
  }
  /** 功能：显示名片背景、头像与角色静态立绘。入参：场景和状态。返回：无。异常：无。 */
  function account(scene,state) {
    const nodes=scene.nodes,catalog=scene.preview_catalog,skin=U.row(catalog.skins,state.itemId);
    const background=U.row(catalog.backgrounds,state.backgroundId) ?? catalog.backgrounds[0];
    const head=U.row(catalog.headshots,state.headshotId) ?? catalog.headshots[0];
    U.image(nodes,"loader_Image",background.config.AccountBackground); U.image(nodes,"loader_PlayerPhoto",head.config.ProfilePicture);
    const art=U.skinField(skin?.config,"character",state); U.image(nodes,"loader_Skin_Image",art,undefined,catalog.offsets[art] ?? [0,0]);
    U.hide(nodes,["list_Operate","com_Fight","com_Achieve","com_Hero","btn_Sure","btn_RefreshSkin","btn_changeName",
      "btn_ShowDataToggle","btn_ShowFightToggle","list_FightData","progress_Exp","txt_PraiseNum",
      "txt_FightCount","txt_WinCount","txt_HeroCardCount","txt_Hero","txt_AdornCount","txt_SkinCount",
      ...Array.from({length:6},(_,index)=>"btn_Achieve_"+index)]);
    const label=U.one(nodes,"com_Label");
    U.hide(nodes,["txt_PlayerName","txt_lv","n77"],label);
    if(label)delete label.action;
    U.text(nodes,"txt_StatisticalTip","账号数据未读取");
    scene.preview_notice="名片仅展示本地静态资源；昵称、等级、成就和战绩没有读取。";
  }
  globalThis.APMMPreviewCharacters={controllers,hero,account};
})();
