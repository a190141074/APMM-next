/* 用途：诊断真实非透明像素在画布与裁剪区域中的可见范围。作者：待填写。修改记录：2026-11-17，增加立绘可见性检查。 */
(function(){
  "use strict";
  /** 功能：取两个矩形交集。入参：边界矩形。返回：非负交集。异常：无。 */
  function intersect(a,b){const left=Math.max(a.left,b.left),top=Math.max(a.top,b.top),right=Math.min(a.right,b.right),bottom=Math.min(a.bottom,b.bottom);return {left,top,right:Math.max(left,right),bottom:Math.max(top,bottom)};}
  /** 功能：根据透明范围与祖先裁剪诊断图片。入参：图片元素、资源、画布及可选平铺表面。返回：可见性证据。异常：无。 */
  function inspect(image,resource,canvas,painted=image){
    const rect=painted.getBoundingClientRect(),bounds=resource.alpha_bounds;
    if(bounds===null)return {visible:false,reason:"图像全部透明",pixels:0};
    let area={left:rect.left,top:rect.top,right:rect.right,bottom:rect.bottom};
    if(bounds){area={left:rect.left+rect.width*bounds[0]/resource.width,top:rect.top+rect.height*bounds[1]/resource.height,right:rect.left+rect.width*bounds[2]/resource.width,bottom:rect.top+rect.height*bounds[3]/resource.height};}
    const own=getComputedStyle(painted);
    let current=painted.parentElement,opacity=own.display==="none"||own.visibility==="hidden"?0:Number(own.opacity);
    while(current){
      const style=getComputedStyle(current);opacity*=Number(style.opacity);
      if(style.display==="none"||style.visibility==="hidden")opacity=0;
      if(current===canvas||["hidden","auto","scroll","clip"].includes(style.overflow))area=intersect(area,current.getBoundingClientRect());
      if(current===canvas)break;current=current.parentElement;
    }
    const pixels=(area.right-area.left)*(area.bottom-area.top),visible=pixels>0&&opacity>0&&image.naturalWidth>0;
    return {visible,reason:visible?"可见":opacity===0?"透明度或显示规则隐藏":"非透明内容位于画布或裁剪区域外",pixels,alphaChecked:bounds!==undefined,bounds:area};
  }
  globalThis.APMMPreviewVisibility={inspect,intersect};
})();
