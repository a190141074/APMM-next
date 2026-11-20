/* 用途：统一只读导航与位置恢复，仅保留当前页面场景，关闭后忽略迟到的页面加载。 */
(function () {
  "use strict";
  /** 功能：创建与资源缓存分离的路由器。入参：初始会话及加载、绘制接口。返回：导航和状态读取接口。异常：不支持的状态或宿主加载失败。 */
  function create(initial, options) {
    const S=globalThis.APMMPreviewState;
    let session=initial,state=S.normalize(initial.scene.preview_page,options.view?.state??initial.scene.view_state,initial.scene.preview_catalog);
    let history=structuredClone(options.view?.history??[]),busy=false,disposed=false;
    /** 功能：读取当前画布及导航快照。入参：无。返回：可序列化查看状态。异常：无。 */
    function capture() { return disposed ? {} : {...options.capture(),state:structuredClone(state),history:structuredClone(history)}; }
    /** 功能：进入路由并按需加载页面模板。入参：状态、画布位置。返回：异步完成。异常：模板加载失败。 */
    async function enter(next,view) {
      const loaded=next.page===session.scene.preview_page?session:await options.loadPage(next.page,next);
      if(disposed)return false;
      session=loaded;state=S.normalize(next.page,next,loaded.scene.preview_catalog);
      options.render(session,state,view);
      return true;
    }
    /** 功能：执行页面操作并维护分层历史。入参：官方按钮操作。返回：异步完成。异常：交由错误回调呈现。 */
    async function action(value) {
      if(busy||disposed)return;
      busy=true;
      const previous=capture(),oldHistory=history;
      try {
        if(value.kind==="back" || value.kind==="close") {
          const parent=S.parent(state), wanted=S.routeKey(parent);
          const index=history.findLastIndex(entry=>S.routeKey(entry.state)===wanted);
          if(index>=0) {const saved=history[index];history=history.slice(0,index);if(!await enter(saved.state,saved.view))return;}
          else if(!await enter(parent,previous))return;
        } else {
          const next=S.transition(state,value,session.scene.preview_catalog);
          const boundary=S.routeKey(next)!==S.routeKey(state);
          if(boundary) history=[...history,{state:structuredClone(state),view:options.capture()}].slice(-96);
          const view={...previous,listScroll:boundary?{}:previous.listScroll};
          if(value.kind==="filter")view.listScroll={};
          if(!await enter(next,view))return;
        }
        options.onState?.(state);
      } catch(error) {if(!disposed){history=oldHistory;options.onError(String(error));}}
      finally {busy=false;}
    }
    /** 功能：替换当前页面快照并保留查看状态。入参：新会话。返回：无。异常：页面身份不同。 */
    function update(next,repaint=true) {if(disposed)return;if(next.scene.preview_page!==state.page)throw Error("更新快照的页面不一致。");session=next;if(repaint)options.render(session,state,options.capture());}
    /** 功能：绘制初始路由。入参：无。返回：无。异常：模板损坏。 */
    function start() {if(!disposed)options.render(session,state,options.view);}
    /** 解除完整场景与宿主回调；进行中的加载只能结束等待，不能恢复旧页面。 */
    function dispose() {disposed=true;session=null;initial=null;state=null;history=[];options={};}
    return {action,capture,update,start,dispose};
  }
  globalThis.APMMPreviewRouter={create};
})();
