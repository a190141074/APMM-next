/* 用途：绑定官方六类装扮及可用静态缩略图。作者：待填写。修改记录：2026-11-17，补齐页签并明确三维和视频的预览边界。 */
(function () {
  "use strict";
  const U = globalThis.APMMPreviewUtils, C = globalThis.APMMPreviewControllers;
  const tabs = [{id:"headshots",name:"头像",page:"0"},{id:"backgrounds",name:"名片",page:"1"},{id:"cardbacks",name:"卡牌",page:"2"},
    {id:"dice",name:"骰子",page:"3"},{id:"effects",name:"终结特效",page:"4"},{id:"mainBackgrounds",name:"主页背景",page:"6"}];
  /** 功能：按官方页面标识切换装扮区。入参：场景和查看状态。返回：无。异常：官方页签缺失。 */
  function controllers(scene, state) { C.select(scene.nodes.find(node=>node.id==="root"), "slot", tabs.find(tab => tab.id === state.category)?.page ?? "1"); }
  /** 功能：绑定六类完整名单和所选静态资源。入参：场景和查看状态。返回：无。异常：官方列表或组件缺失。 */
  function bind(scene, state) {
    const nodes=scene.nodes, catalog=scene.preview_catalog;
    U.list(scene,U.one(nodes,"list_Tab"),tabs.filter(tab=>Array.isArray(catalog[tab.id])),"tabs",state);
    const rows=catalog[state.category] ?? catalog.backgrounds, row=U.row(rows,state.objectId) ?? rows[0];
    U.list(scene,U.one(nodes,"list_Items"),U.filter(rows,state),state.category,state);
    if (!row) { scene.preview_notice="本地官方配置没有此类可展示条目。"; return; }
    U.text(nodes,"txt_Name",U.label(row)); U.text(nodes,"txt_Desc",row.description || "仅预览；账号拥有与装备状态未读取。");
    const label=U.one(nodes,"com_Label");
    U.image(nodes,"loader_Image",(state.category==="backgrounds"?row:catalog.backgrounds[0]).config.AccountBackground,label);
    U.image(nodes,"loader_PlayerPhoto",(state.category==="headshots"?row:catalog.headshots[0]).config.ProfilePicture,label);
    U.hide(nodes,["txt_PlayerName","txt_lv","n77"],label);
    if (state.category==="cardbacks") {
      const card=U.one(nodes,"com_CardBack");
      U.image(nodes,"loader_CardBack",row.config.CardBack,card);
    }
    if (["dice","effects","mainBackgrounds"].includes(state.category)) {
      const preview=U.one(nodes,"com_MainBack");
      if (preview) {
        preview.visible=true; preview.image={resource:"external:"+row.previewImage};
        preview.loader={align:1,vertical_align:1,fill:1}; preview.binding={application_slot:row.previewImage,table:"Item.Infos.icon"};
        if (!row.previewImage) { delete preview.image; preview.preview_missing="本地没有可用的官方静态缩略图。"; }
      }
      scene.preview_notice="仅显示官方静态缩略图；骰子三维旋转、终结特效和主页视频不模拟，账号拥有与装备状态未读取。";
    }
    U.hide(nodes,["btn_link","btn_Video","com_Item_Head","com_Item_Label","com_Item_Card","com_Item_Dice","com_Item_Effect","com_Item_Main","n89"]);
    if(label)delete label.action;
  }
  globalThis.APMMPreviewFashion={controllers,bind,tabs};
})();
