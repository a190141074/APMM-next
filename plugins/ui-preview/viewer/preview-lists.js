/* 用途：按照官方列表布局计算可见行并释放离屏实例。作者：待填写。修改记录：2026-11-17，为全部虚拟列表接入拖动滚动。 */
(function () {
  "use strict";
  /** 功能：计算官方流式、单行列及分页列表位置。入参：列表及模板尺寸。返回：项目位置和内容范围。异常：不支持的布局。 */
  function layout(node) {
    const data=node.virtual,l=node.list,base=data.blueprint[0], count=data.rows.length;
    const [top,bottom,left,right]=l.margin??[0,0,0,0];
    const width=Math.max(1,node.rect.width-left-right),height=Math.max(1,node.rect.height-top-bottom);
    let w=base.rect.width,h=base.rect.height;
    if(l.auto_resize && l.layout===0)w=width;
    if(l.auto_resize && l.layout===1)h=height;
    const dx=Math.max(1,w+l.column_gap),dy=Math.max(1,h+l.line_gap);
    const columns=l.column_count||Math.max(1,Math.floor((width+l.column_gap)/dx));
    const lines=l.line_count||Math.max(1,Math.floor((height+l.line_gap)/dy));
    const positions=[]; let cw=0,ch=0;
    for(let i=0;i<count;i++) {
      let x=0,y=0;
      if(l.layout===0)y=i*dy;
      else if(l.layout===1)x=i*dx;
      else if(l.layout===2){x=i%columns*dx;y=Math.floor(i/columns)*dy;}
      else if(l.layout===3){x=Math.floor(i/lines)*dx;y=i%lines*dy;}
      else if(l.layout===4){const page=Math.floor(i/(columns*lines)),offset=i%(columns*lines);x=page*width+offset%columns*dx;y=Math.floor(offset/columns)*dy;}
      else throw Error("未知官方列表布局："+l.layout);
      positions.push({x,y,width:w,height:h});cw=Math.max(cw,x+w);ch=Math.max(ch,y+h);
    }
    const ax=Math.floor(Math.max(0,width-cw)*[0,.5,1][l.align??0]);
    const ay=Math.floor(Math.max(0,height-ch)*[0,.5,1][l.vertical_align??0]);
    for(const p of positions){p.x+=left+ax;p.y+=top+ay;}
    return {positions,width:Math.max(node.rect.width,cw+left+right),height:Math.max(node.rect.height,ch+top+bottom)};
  }
  /** 功能：维护一个列表的可见模板实例。入参：元素、列表、场景、渲染钩子及位置。返回：释放和位置读取接口。异常：模板损坏。 */
  function create(element,node,scene,hooks,saved={}) {
    const geometry=layout(node),spacer=document.createElement("div"),active=new Map();
    Object.assign(element.style,{overflow:"auto",pointerEvents:"auto",overscrollBehavior:"contain"});
    const releaseDrag=globalThis.APMMPreviewDragScroll.attach(element,()=>hooks.canDrag?.()!==false);
    Object.assign(spacer.style,{position:"relative",width:geometry.width+"px",height:geometry.height+"px",pointerEvents:"none"});element.append(spacer);
    let frame=0,disposed=false;
    /** 功能：更新可见项目并撤销离屏图片。入参：无。返回：无。异常：模板绑定失败。 */
    function refresh() {
      frame=0;if(disposed)return;
      const x=element.scrollLeft,y=element.scrollTop,visible=new Set();
      for(let i=0;i<geometry.positions.length;i++) {
        const p=geometry.positions[i];
        if(p.x+p.width<x||p.x>x+node.rect.width||p.y+p.height<y||p.y>y+node.rect.height)continue;
        visible.add(i);
        if(!active.has(i)) {
          const nodes=globalThis.APMMPreviewItems.materialize(node,i,scene);
          nodes[0].rect={...p};nodes[0].x=p.x;nodes[0].y=p.y;
          const el=hooks.add(nodes,spacer);
          if(node.list.render_order===1)el.style.zIndex=String(geometry.positions.length-i);
          active.set(i,{nodes,el});
        }
      }
      for(const [i,entry] of active)if(!visible.has(i)){hooks.remove(entry.nodes);entry.el.remove();active.delete(i);}
      hooks.onScroll?.(node.id,{left:x,top:y});
    }
    /** 功能：合并同一帧内的滚动更新。入参：无。返回：无。异常：无。 */
    function scroll(){if(!frame)frame=requestAnimationFrame(refresh);}
    element.scrollLeft=saved.left??0;element.scrollTop=saved.top??0;
    element.addEventListener("scroll",scroll,{passive:true});refresh();
    /** 功能：解除列表事件并释放全部动态节点。入参：无。返回：无。异常：无。 */
    function dispose(){disposed=true;cancelAnimationFrame(frame);releaseDrag();element.removeEventListener("scroll",scroll);for(const entry of active.values())hooks.remove(entry.nodes);active.clear();}
    return {dispose,getView:()=>({left:element.scrollLeft,top:element.scrollTop})};
  }
  globalThis.APMMPreviewLists={layout,create};
})();
