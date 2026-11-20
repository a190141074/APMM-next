/* 用途：装配独立插件的官方预览界面，保持画布状态并在关闭时释放场景与路由。 */
(function () {
  "use strict";
  /** 功能：创建仅写入文本的元素。入参：标签、样式和文本。返回：元素。异常：DOM 不可用。 */
  function element(tag,className,text) {const el=document.createElement(tag);el.className=className;if(text!==undefined)el.textContent=text;return el;}
  /** 功能：创建带标签的复选框。入参：文字。返回：标签和控件。异常：DOM 不可用。 */
  function checkbox(text) {const label=element("label",""),input=element("input","");input.type="checkbox";label.append(input," "+text);return {label,input};}
  /** 功能：按来源选择初始比较模式，避免无覆盖首页掩盖后续对象的实际应用。入参：快照。返回：原版或所选 Mod 模式。异常：无。 */
  function sourceMode(value) {return Object.keys(value.overrides??{}).length||["temporary-candidate","actual-enabled-files"].includes(value.snapshot?.sourceKind)?"current":"original";}
  /** 功能：装配独立可迁移查看器。入参：容器、初始会话和宿主适配。返回：更新及释放接口。异常：版本或模板损坏。 */
  function mount(host,initialSession,options={}) {
    let session=initialSession,scene,overlay,engine,router,disposed=false,fitted=!options.view;
    let mode=options.view?.mode??options.mode??sourceMode(session);
    const shell=element("section","ui-scene-viewer ui-scene-focused ui-mod-viewer"),toolbar=element("div","ui-scene-toolbar");
    const back=element("button","","返回"),fit=element("button","","适配画布"),debug=element("button","","显示调试面板");
    const compare=element("select","");compare.setAttribute("aria-label","贴图显示模式");
    for(const [value,title] of [["current","所选 Mod"],["original","原版"]]){const option=element("option","",title);option.value=value;compare.append(option);}compare.value=mode;
    const highlight=checkbox("高亮替换位置"),inspect=checkbox("检查贴图");
    const zoom=element("input","");zoom.type="range";zoom.min="5";zoom.max="200";zoom.setAttribute("aria-label","画布缩放");
    const zoomLabel=element("span",""),caption=element("span","ui-scene-caption");
    toolbar.append(back,compare,fit,debug,zoom,zoomLabel,highlight.label,inspect.label,caption);
    const controls=element("div","ui-preview-controls"),grid=element("div","ui-scene-grid"),tree=element("aside","ui-scene-tree"),stage=element("div","ui-scene-stage");
    const inspector=element("aside","ui-scene-inspector"),properties=element("pre","ui-scene-properties","开启检查贴图后，点击画布查看完整应用槽位。");inspector.append(element("h3","","贴图来源与节点"),properties);
    const notice=element("p","ui-mod-notice");notice.setAttribute("role","status");
    const diagnostics=element("details","ui-scene-diagnostics"),messages=element("div","ui-scene-diagnostic-list");diagnostics.append(element("summary","","来源状态与未模拟内容"),messages);
    grid.append(tree,stage,inspector);shell.append(toolbar,controls,grid,notice,diagnostics);host.replaceChildren(shell);
    /** 功能：显示可定位失败。入参：错误文本。返回：无。异常：无。 */
    function error(text){notice.textContent=text;options.onError?.(text);}
    /** 功能：通过共用路由执行查看操作。入参：官方操作。返回：异步完成。异常：在页内报告。 */
    async function action(value) {
      if(router)return router.action(value);
      if(options.onAction)return options.onAction(value);
      const follow=globalThis.APMMPreviewNavigation?.create(globalThis.APMM_PREVIEW_BOOK??[],session.id,()=>error("旧静态快照没有包含此页面，需导出完整目录包。"));
      if(follow)follow(value);else error("旧静态快照不支持完整目录导航。");
    }
    /** 功能：读取动态节点及精确资源来源。入参：标识。返回：无。异常：无。 */
    function select(id){const node=engine.getNode(id),source=overlay.source(node);properties.textContent=JSON.stringify({source,node,visibility:engine.getVisibility().find(r=>r.id===id)},null,2);options.onSource?.(source);}
    /** 功能：显示缩放读数。入参：比例。返回：无。异常：无。 */
    function displayZoom(value){zoom.value=String(value*100);zoomLabel.textContent=Math.round(value*100)+"%";}
    /** 功能：更新当前可见替换高亮。入参：无。返回：无。异常：无。 */
    function updateHighlight(){const ids=highlight.input.checked?engine.getVisibility().filter(r=>overlay.source(engine.getNode(r.id))?.overridden).map(r=>r.id):[];engine.highlight(ids);}
    /** 功能：按需生成节点检查列表。入参：无。返回：无。异常：无。 */
    function buildTree(){tree.replaceChildren(element("h3","","当前官方节点"));for(const node of scene.nodes){if(!engine.getNode(node.id)||node.visible===false)continue;const button=element("button","ui-scene-tree-row",node.name);button.addEventListener("click",()=>{engine.select(node.id);select(node.id);});tree.append(button);}}
    /** 功能：展示快照来源、缺失项及能力版本。入参：无。返回：无。异常：无。 */
    function describe(){
      messages.replaceChildren();
      if(scene.preview_data_version!==2)messages.append(element("p","","旧静态快照：不具备完整目录浏览能力。"));
      for(const row of session.observations??[])if(row.status!=="original")messages.append(element("p","",row.canonical+"："+row.status+" "+(row.issues??[]).join("；")));
      const unreleased=scene.preview_unreleased_resources??[];
      if(unreleased.length)messages.append(element("p","ui-preview-unreleased-notice","当前版本有 "+unreleased.length+" 项官方暂未发布素材；已发布内容可完整离线导出，不属于解包遗漏。"));
      for(const diagnostic of scene.diagnostics??[])messages.append(element("p","",diagnostic.message));
      const time=session.snapshot?.capturedAt,kind=session.snapshot?.sourceKind;
      const source=({"official-local":"随包官方原版","temporary-candidate":"临时候选快照","actual-enabled-files":"实际应用快照","exported-snapshot":"导出时快照"})[kind]??"预览快照";
      caption.textContent=(scene.view_label??scene.name)+(time?" · "+source+" "+new Date(time).toLocaleString():"");
      const enabled=(session.observations??[]).some(r=>["applied","temporary","enabled-unverified"].includes(r.status))||Object.keys(session.overrides??{}).length>0;
      notice.textContent=(kind==="temporary-candidate"?"正在临时查看所选候选，尚未应用到游戏。":kind==="official-local"?"正在查看随包官方原版，无需游戏目录。":enabled?"按当前快照预览所选 Mod。":"此快照使用官方原版。")+" "+(scene.preview_notice??"当前版本已发布的官方静态内容可预览；所有操作只改变查看状态。")+" 不模拟账号拥有、装备、购买、领取或升级。";
      if(unreleased.length)notice.textContent+=" 本页 "+unreleased.length+" 项官方暂未发布内容单独标记，不阻断已发布内容的离线导出。";
      if(session.snapshot?.sourceKind==="exported-snapshot")notice.textContent+=" 此包代表导出时状态。";
    }
    /** 功能：组合模板并释放上一页面的图片和监听器。入参：会话、查看状态及位置。返回：无。异常：模板损坏。 */
    function render(next,state,view){
      engine?.dispose();
      if(view?.mode){mode=view.mode;compare.value=mode;}
      session=next;scene=globalThis.APMMPreviewBind?.bind(next.scene,state)??next.scene;
      overlay=globalThis.APMMModOverlay.create({...next,scene});overlay.setMode(mode);
      engine=globalThis.APMMScene.create(stage,scene,{assetUrl:path=>(session.assetUrl??options.assetUrl??(p=>p))(path),interaction:inspect.input.checked?"inspect":"browse",view,resolveResource:key=>overlay.resolve(key),onSelect:select,onAction:action,onMissing:(id,path)=>error("素材读取失败："+id+"（"+path+"）")});
      if(view?.zoom){engine.restoreView(view);displayZoom(view.zoom);}else displayZoom(engine.fit());
      controls.hidden=true;
      if(!shell.classList.contains("ui-scene-focused"))buildTree();describe();updateHighlight();
    }
    /** 功能：加载另一页面模板，宿主仅负责资源访问。入参：页面及初始状态。返回：会话。异常：宿主未提供模板。 */
    async function loadPage(page,state){if(options.loadPage)return options.loadPage(page,state);if(globalThis.APMMPreviewBundle)return globalThis.APMMPreviewBundle.load(page);throw Error("宿主未提供页面模板："+page);}
    /** 功能：保存画布及对比模式。入参：无。返回：位置快照。异常：无。 */
    function capture(){return {...engine?.getView(),mode};}
    if(initialSession.scene.preview_data_version===2){router=globalThis.APMMPreviewRouter.create(initialSession,{view:options.view,capture,render,loadPage,onError:error,onState:options.onState});router.start();}else render(initialSession,initialSession.scene.view_state,options.view);
    back.addEventListener("click",()=>action({kind:"back"}));
    compare.addEventListener("change",()=>{mode=compare.value;overlay.setMode(mode);engine.refreshResources();updateHighlight();options.onMode?.(mode);});
    fit.addEventListener("click",()=>{fitted=true;displayZoom(engine.fit());});
    debug.addEventListener("click",()=>{const hidden=shell.classList.toggle("ui-scene-focused");debug.textContent=hidden?"显示调试面板":"收起调试面板";if(!hidden)buildTree();if(fitted)displayZoom(engine.fit());});
    zoom.addEventListener("input",()=>{fitted=false;displayZoom(engine.setZoom(Number(zoom.value)/100));});
    highlight.input.addEventListener("change",updateHighlight);
    inspect.input.addEventListener("change",()=>{engine.setInteraction(inspect.input.checked?"inspect":"browse");if(inspect.input.checked){shell.classList.remove("ui-scene-focused");debug.textContent="收起调试面板";buildTree();}if(fitted)displayZoom(engine.fit());});
    const resize=new ResizeObserver(()=>{if(fitted&&!disposed)displayZoom(engine.fit());});resize.observe(stage);
    /** 功能：读取可迁移查看状态。入参：无。返回：路由、历史及画布快照。异常：无。 */
    function getView(){return router?.capture()??capture();}
    /** 功能：更新当前资源快照。入参：会话。返回：无。异常：页面身份不一致。 */
    function update(next){
      if(disposed)return;
      const sameTemplate=next.sourceSceneId&&next.sourceSceneId===session.sourceSceneId&&next.scene.preview_page===session.scene.preview_page;
      const before=session.snapshot,after=next.snapshot;
      if(before?.sourceKind!==after?.sourceKind||before?.candidate?.hash!==after?.candidate?.hash||before?.candidate?.canonical!==after?.candidate?.canonical){mode=sourceMode(next);compare.value=mode;}
      if(sameTemplate){
        session=next;overlay=globalThis.APMMModOverlay.create({...next,scene});overlay.setMode(mode);
        router?.update(next,false);engine.refreshResources();describe();updateHighlight();
      }else if(router)router.update(next);else render(next,next.scene.view_state,capture());
    }
    /** 功能：读取当前实际图片可见性。入参：无。返回：诊断列表。异常：无。 */
    function getVisibility(){return engine?.getVisibility()??[];}
    /** 功能：释放全部查看器资源。入参：无。返回：无。异常：无。 */
    function dispose(){
      if(disposed)return;
      options.onView?.(getView());disposed=true;resize.disconnect();router?.dispose();engine.dispose();host.replaceChildren();
      router=null;engine=null;session=null;initialSession=null;scene=null;overlay=null;options={};
    }
    return {update,dispose,getView,getVisibility,action};
  }
  globalThis.APMMModViewer={mount};
})();
