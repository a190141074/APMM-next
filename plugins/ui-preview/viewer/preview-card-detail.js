/* 用途：绑定官方手牌详情、异画列表及获取方式。作者：待填写。修改记录：2026-11-17，恢复手牌弹窗的异画布局。 */
(function () {
  "use strict";
  const U=globalThis.APMMPreviewUtils,C=globalThis.APMMPreviewControllers;
  /** 功能：为一张手牌建立普通版与异画版候选。入参：官方目录和手牌。返回：与配置同序的版本列表。异常：无。 */
  function variants(catalog,row) {
    const matches=(catalog.altArts??[]).filter(entry=>String(entry.cardId)===row.id);
    const result=[{id:row.id,variantId:"",name:row.name,previewImage:row.config.image,config:row.config}];
    for(const entry of matches)for(const art of entry.cardAltArtConfigureItems??[])result.push({
      id:String(art.altArtId),variantId:String(art.altArtId),name:art.name||row.name+"（异画）",
      previewImage:art.previewImage||art.AccountBackground,previewImageSfw:art.previewImageSfw,config:art,way:art.way
    });
    return result;
  }
  /** 功能：取得版本对应的获取方式文字。入参：目录、手牌和当前版本。返回：官方简体方式名称。异常：无。 */
  function way(catalog,row,variant) {
    return variant?.variantId?variant.way||"未读取":catalog.defaultCardWay||"默认";
  }
  /** 功能：绑定官方版本列表项，不伪造账号解锁状态。入参：模板节点、版本和查看状态。返回：无。异常：无。 */
  function variant(nodes,row,state) {
    const root=nodes[0],selected=row.variantId===String(state.altArtId??"");
    C.selectIndex(root,"isSelected",selected?1:0);C.selectIndex(root,"redPoint",0);C.apply(nodes,{},state.page);
    U.image(nodes,"loader_icon",state.sfw&&row.previewImageSfw?row.previewImageSfw:row.previewImage);U.text(nodes,"title",row.name);
    root.action={kind:"select",viewState:{altArtId:row.variantId||undefined}};
    root.preview_native_selected=true;root.preview_selected=selected;
    root.preview_object={kind:"cardVariants",id:row.id};root.preview_label=row.name;
  }
  /** 功能：绑定卡牌主图、版本列表、切牌操作和获取方式。入参：场景及查看状态。返回：无。异常：官方详情模板缺失。 */
  function bind(scene,state) {
    const nodes=scene.nodes,root=nodes.find(node=>node.id==="card-detail");
    if(!root)return;
    const open=["cards","events","mapEvents"].includes(state.modal);
    root.visible=open;
    if(!open)return;
    const cards=state.modal==="cards",catalog=scene.preview_catalog;
    C.select(root,"state",cards?"1":"0");
    for(const name of ["btn_Bg","btn_back"]) {
      const button=U.one(nodes,name,root);if(button)button.action={kind:"close"};
    }
    const backdrop=U.one(nodes,"btn_Bg",root);
    if(backdrop)backdrop.opacity=.75;
    const collection=state.modal==="mapEvents"?catalog.mapEvents:catalog[state.modal]??[];
    const ordered=state.detailIds?.map(id=>U.row(collection,id)).filter(Boolean);
    const rows=ordered?.length?ordered:collection;
    const row=U.row(rows,state.objectId);if(!row){root.visible=false;return;}
    const at=rows.indexOf(row);
    for(const [name,step] of [["btn_Previous",-1],["btn_Next",1]]) {
      const button=U.one(nodes,name,root);
      if(button)button.action={kind:"select",viewState:{objectId:rows[(at+step+rows.length)%rows.length].id,altArtId:undefined}};
    }
    if(!cards) {
      const card=U.one(nodes,"com_Card",root);
      if(card)card.preview_blocker=true;
      if(card)globalThis.APMMPreviewItems.card(nodes.filter(node=>node.id===card.id||node.id.startsWith(card.id+"/")),row,catalog,state,nodes);
      U.hide(nodes,["btn_way","com_tip"],root);
      return;
    }
    // 参考游戏截图中的详情直接覆盖图鉴，仅移除这两个独立装饰底板，避免遮住原列表。
    for(const node of nodes)if(node.parent===root.id&&["n15","n18"].includes(node.name))node.visible=false;
    const alt=variants(catalog,row).find(entry=>entry.variantId&&entry.variantId===String(state.altArtId??""));
    const staticArt=alt?.config.AccountBackgroundSpine||alt?.config.AccountBackgroundVideo?alt.previewImage:alt?.config.AccountBackground;
    const selected=alt?{...row,config:{...row.config,image:staticArt,imageSfw:alt.previewImageSfw??staticArt}}:row;
    const card=U.one(nodes,"AltArtCard",root);
    if(card) {
      card.preview_blocker=true;
      globalThis.APMMPreviewItems.card(nodes.filter(node=>node.id===card.id||node.id.startsWith(card.id+"/")),selected,catalog,state,nodes);
      if(alt?.config.CardFront) {
        U.image(nodes,"loader_CardFrame",alt.config.CardFront,card);
        for(const node of U.named(nodes,"loader_CardFrame",card))node.color="#ffffffff";
      }
    }
    const previous=U.one(nodes,"Btn_Previous_AltArt",root),next=U.one(nodes,"Btn_Next_AltArt",root);
    for(const [button,step] of [[previous,-1],[next,1]])if(button){button.visible=rows.length>1;button.action={kind:"select",viewState:{objectId:rows[(at+step+rows.length)%rows.length].id,altArtId:undefined}};}
    const listing=U.one(nodes,"list_altCard",root);
    if(listing)U.list(scene,listing,variants(catalog,row),"cardVariants",state);
    const wayButton=U.one(nodes,"btn_way",root);
    if(wayButton) {
      const title=U.one(nodes,"txt_Title",wayButton),label="获取方式-"+way(catalog,row,alt);
      if(title)U.text(nodes,"txt_Title",label,wayButton);
      if(title?.text)title.text.color="#ffffffff";
      U.hide(nodes,["n93","n94","n97","group_Signal"],wayButton);
      delete wayButton.action;
    }
    U.hide(nodes,["btn_Previous","btn_Next","com_tip"],root);
  }
  globalThis.APMMPreviewCardDetail={bind,variants,variant};
})();
