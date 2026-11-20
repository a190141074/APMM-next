/* 用途：为游戏列表提供按住拖动、触控和键盘滚动。作者：待填写。修改记录：2026-11-17，隐藏原生滚动条并避免拖动后误点击。 */
(function () {
  "use strict";
  /** 功能：向可滚动容器安装统一的拖动交互。入参：容器及是否允许拖动的回调。返回：释放函数。异常：无。 */
  function attach(element,enabled=()=>true) {
    let drag=null,suppressUntil=0;
    element.classList.add("ui-preview-scroll");
    if(!element.hasAttribute("tabindex"))element.tabIndex=0;
    /** 功能：记录起点，保留普通点击及输入操作。入参：指针按下事件。返回：无。异常：无。 */
    function down(event) {
      if(!enabled()||!event.isPrimary||event.button!==0||event.target.closest("input,textarea,select"))return;
      if(element.scrollWidth<=element.clientWidth&&element.scrollHeight<=element.clientHeight)return;
      const rect=element.getBoundingClientRect();
      drag={id:event.pointerId,x:event.clientX,y:event.clientY,left:element.scrollLeft,top:element.scrollTop,
        sx:rect.width/Math.max(1,element.offsetWidth),sy:rect.height/Math.max(1,element.offsetHeight),moved:false};
      suppressUntil=0;
    }
    /** 功能：超过移动阈值后捕获指针并换算画布缩放。入参：指针移动事件。返回：无。异常：无。 */
    function move(event) {
      if(!drag||event.pointerId!==drag.id)return;
      const dx=event.clientX-drag.x,dy=event.clientY-drag.y;
      if(!drag.moved&&Math.hypot(dx,dy)<5)return;
      if(!drag.moved){drag.moved=true;element.setPointerCapture(event.pointerId);element.classList.add("ui-preview-dragging");}
      event.preventDefault();
      element.scrollLeft=drag.left-dx/Math.max(.01,drag.sx);
      element.scrollTop=drag.top-dy/Math.max(.01,drag.sy);
    }
    /** 功能：结束拖动并暂时抑制浏览器合成的点击。入参：松开、取消或捕获丢失事件。返回：无。异常：无。 */
    function end(event) {
      if(!drag||event.pointerId!==drag.id)return;
      const moved=drag.moved;drag=null;
      if(moved)suppressUntil=performance.now()+500;
      element.classList.remove("ui-preview-dragging");
      if(element.hasPointerCapture(event.pointerId))element.releasePointerCapture(event.pointerId);
    }
    /** 功能：拦截拖动释放产生的点击，保留键盘激活。入参：点击事件。返回：无。异常：无。 */
    function click(event) {
      if(event.detail!==0&&performance.now()<suppressUntil){event.preventDefault();event.stopImmediatePropagation();}
    }
    /** 功能：支持无滚动条时的键盘浏览。入参：按键事件。返回：无。异常：无。 */
    function key(event) {
      if(event.target!==element)return;
      const amount={ArrowDown:[0,80],ArrowUp:[0,-80],ArrowLeft:[-80,0],ArrowRight:[80,0],PageDown:[0,element.clientHeight*.8],PageUp:[0,-element.clientHeight*.8]}[event.key];
      if(amount){event.preventDefault();element.scrollBy(amount[0],amount[1]);}
    }
    element.addEventListener("pointerdown",down);element.addEventListener("pointermove",move,{passive:false});
    for(const name of ["pointerup","pointercancel","lostpointercapture"])element.addEventListener(name,end);
    element.addEventListener("click",click,true);element.addEventListener("keydown",key);
    /** 功能：释放事件和指针捕获，避免切页遗留交互。入参：无。返回：无。异常：无。 */
    function dispose() {
      if(drag&&element.hasPointerCapture(drag.id))element.releasePointerCapture(drag.id);drag=null;
      element.removeEventListener("pointerdown",down);element.removeEventListener("pointermove",move);
      for(const name of ["pointerup","pointercancel","lostpointercapture"])element.removeEventListener(name,end);
      element.removeEventListener("click",click,true);element.removeEventListener("keydown",key);
      element.classList.remove("ui-preview-scroll","ui-preview-dragging");
    }
    return dispose;
  }
  globalThis.APMMPreviewDragScroll={attach};
})();
