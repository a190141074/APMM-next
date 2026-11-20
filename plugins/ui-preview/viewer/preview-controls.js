/* 用途：绑定游戏原有搜索框、下拉菜单和难度按钮。作者：待填写。修改记录：2026-11-16，移除查看器自创的目录操作。 */
(function () {
  "use strict";
  const U=globalThis.APMMPreviewUtils,C=globalThis.APMMPreviewControllers;
  /** 功能：按官方父子坐标计算菜单锚点。入参：场景与节点。返回：画布坐标。异常：无。 */
  function anchor(scene,node) {
    let x=node.rect.x,y=node.rect.y+node.rect.height,current=scene.nodes.find(n=>n.id===node.parent);
    while(current){x=current.rect.x+x*(current.scale?.[0]??1);y=current.rect.y+y*(current.scale?.[1]??1);current=scene.nodes.find(n=>n.id===current.parent);}
    return {x,y};
  }
  /** 功能：把官方候选项装入该控件引用的原版菜单。入参：场景、控件、名单、状态字段与状态。返回：无。异常：缺少下拉模板。 */
  function dropdown(scene,node,rows,field,state) {
    if(!node)return;
    const current=U.row(rows,state[field])??rows[0];
    U.text(scene.nodes,"title",current?.name??"",node);
    node.action={kind:"state",viewState:{dropdown:state.dropdown===node.id?undefined:node.id}};
    const popup=scene.nodes.find(n=>n.id===node.preview_dropdown);
    if(!popup)throw Error("官方下拉菜单未提取："+node.id);
    popup.visible=state.dropdown===node.id;
    const listing=U.one(scene.nodes,"list",popup);
    U.list(scene,listing,rows,"filters",state,{field});
    const point=anchor(scene,node);popup.rect={...popup.rect,...point};
    if(listing){const sample=listing.virtual.blueprint[0],height=rows.length*(sample.rect.height+(listing.list.line_gap??0));listing.rect.height=height;popup.rect.height=height+(popup.margin?.[0]??0)+(popup.margin?.[1]??0);}
  }
  /** 功能：驱动官方搜索和筛选显示规则。入参：场景及查看状态。返回：无。异常：控制器页不存在。 */
  function controllers(scene,state) {
    for(const [name,kind] of [["com_Cords",state.category==="events"?"events":"cards"],["com_Lands","lands"],["com_Relic","relics"]]) {
      const node=U.one(scene.nodes,name);
      const rows=globalThis.APMMPreviewGallery.filtered(scene.preview_catalog,kind,state);
      C.selectIndex(node,name==="com_Cords"?"showFilter":"showFiter",1);
      // 官方 Search 控制器切换的是无结果提示，不能按输入框是否非空隐藏整个列表。
      C.selectIndex(node,"Search",rows.length?0:1);
    }
    C.selectIndex(U.one(scene.nodes,"com_Difficulty"),"showSelect",state.difficultyOpen?1:0);
  }
  /** 功能：连接官方筛选、输入、清空和难度操作。入参：场景及路由。返回：无。异常：官方模板缺失。 */
  function bind(scene,state) {
    if(state.page!=="NewGameLibrary")return;
    const nodes=scene.nodes,catalog=scene.preview_catalog;
    const modeRows=[{id:"all",name:catalog.cardFilters[0].name},{id:"PVE",name:"PVE"},{id:"PVP",name:"PVP"}];
    for(const [name,rows,field] of [["com_Cords",state.category==="events"?modeRows:catalog.cardFilters,state.category==="events"?"modeFilter":"filter"],["com_Lands",modeRows,"modeFilter"],["com_Relic",catalog.relicFilters,"filter"]]){
      const scope=U.one(nodes,name),input=U.one(nodes,"Search_Input",scope);
      if(input){input.preview_input={field:"query",value:state.query??""};if(input.text)input.text.content=state.query??"";}
      const clear=U.one(nodes,"btn_Clear",scope)??U.one(nodes,"btn_SearchClear",scope);
      if(clear)clear.action={kind:"filter",viewState:{query:""}};
      dropdown(scene,U.one(nodes,"DropDown_Filter",scope),rows,field,state);
    }
    const scope=U.one(nodes,"com_Difficulty"),button=U.one(nodes,"btn_Select",scope);
    if(button){button.action={kind:"state",viewState:{difficultyOpen:!state.difficultyOpen}};U.text(nodes,"title",U.row(catalog.difficulties,state.difficulty??"0")?.name??"",button);}
  }
  globalThis.APMMPreviewControls={controllers,bind};
})();
