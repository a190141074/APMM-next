/* 用途：按官方遮罩引用裁剪组件内容。作者：待填写。修改记录：2026-11-17，支持形状、图片和反向遮罩。 */
(function () {
  "use strict";
  const namespace = "http://www.w3.org/2000/svg";
  let serial = 0;
  /** 功能：创建带属性的 SVG 元素。入参：标签和属性。返回：元素。异常：DOM 创建失败。 */
  function svg(tag, attributes = {}) {
    const element = document.createElementNS(namespace, tag);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
    return element;
  }
  /** 功能：按官方四角半径构造闭合路径。入参：宽、高和左上、右上、左下、右下半径。返回：路径。异常：无。 */
  function rounded(width, height, corners = []) {
    const [tl, tr, bl, br] = Array.from({length: 4}, (_, i) => Math.max(0, Math.min(corners[i] ?? 0, width / 2, height / 2)));
    return "M " + tl + " 0 H " + (width-tr) + " A " + tr + " " + tr + " 0 0 1 " + width + " " + tr +
      " V " + (height-br) + " A " + br + " " + br + " 0 0 1 " + (width-br) + " " + height +
      " H " + bl + " A " + bl + " " + bl + " 0 0 1 0 " + (height-bl) + " V " + tl + " A " + tl + " " + tl + " 0 0 1 " + tl + " 0 Z";
  }
  /** 功能：生成形状遮罩几何。入参：官方节点。返回：SVG 图形或空值。异常：无。 */
  function shape(node) {
    const {width, height} = node.rect, data = node.shape;
    if (!data || data.supported === false) return null;
    if (data.type === 1) return svg("path", {d: rounded(width, height, data.corners)});
    if (data.type === 2) return svg("ellipse", {cx: width/2, cy: height/2, rx: width/2, ry: height/2});
    let points = data.points;
    if (data.type === 4 && data.sides >= 3) {
      points = [];
      for (let i = 0; i < data.sides; i++) {
        const angle = ((data.start_angle ?? 0) + 360*i/data.sides)*Math.PI/180;
        const distance = data.distances?.[i] ?? 1;
        points.push(width/2 + Math.cos(angle)*width/2*distance, height/2 + Math.sin(angle)*height/2*distance);
      }
    }
    if ([3,4].includes(data.type) && points?.length >= 6) return svg("polygon", {
      points: Array.from({length: points.length/2}, (_, i) => points[i*2] + "," + points[i*2+1]).join(" ")
    });
    return null;
  }
  /** 功能：将节点变换转换为同顺序的 SVG 变换。入参：节点。返回：变换字符串。异常：无。 */
  function transform(node) {
    const r = node.rect, pivot = node.pivot ?? [0,0], scale = node.scale ?? [1,1], skew = node.skew ?? [0,0];
    const x = pivot[0]*r.width, y = pivot[1]*r.height;
    return "translate(" + r.x + " " + r.y + ") translate(" + x + " " + y + ") rotate(" + (node.rotation ?? 0) +
      ") matrix(1 " + Math.tan(skew[1]*Math.PI/180) + " " + Math.tan(skew[0]*Math.PI/180) + " 1 0 0) scale(" +
      scale.join(" ") + ") translate(" + (-x) + " " + (-y) + ")";
  }
  /** 功能：安装独立遮罩并保留刷新与释放接口。入参：组件元素、组件节点、节点索引和资源适配。返回：遮罩控制器。异常：引用缺失或图形不支持。 */
  function apply(element, owner, nodes, options) {
    const node = nodes.get(owner.mask.node_id);
    if (!node || node.parent !== owner.id) throw Error("官方遮罩引用无效：" + owner.id);
    const definition = svg("svg", {width: 0, height: 0, "aria-hidden": "true"});
    Object.assign(definition.style, {position: "absolute", pointerEvents: "none"});
    const id = "apmm-mask-" + (++serial), inverse = owner.mask.reversed === true;
    const mask = svg("mask", {id, maskUnits: "userSpaceOnUse", maskContentUnits: "userSpaceOnUse",
      x: 0, y: 0, width: owner.rect.width, height: owner.rect.height, "mask-type": "luminance"});
    if (inverse) mask.append(svg("rect", {width: owner.rect.width, height: owner.rect.height, fill: "white"}));
    const group = svg("g", {transform: transform(node), opacity: node.opacity ?? 1});
    const geometry = node.image ? svg("image", {preserveAspectRatio: "none"}) : shape(node);
    if (!geometry) throw Error("官方遮罩类型尚不支持：" + node.name);
    group.append(geometry); mask.append(group); definition.append(mask); element.append(definition);
    element.style.maskImage = 'url("#' + id + '")';
    element.style.maskMode = "luminance";
    // 遮罩只参与裁剪；将其再画为普通子节点会遮住角色缩略图。
    element.dataset.maskNodeId = node.id;
    let disposed = false;
    /** 功能：同步对比资源和遮罩可见性。入参：无。返回：无。异常：缺失资源由宿主记录。 */
    function refresh() {
      if (disposed) return;
      group.setAttribute("opacity", String(node.visible === false ? 0 : node.opacity ?? 1));
      const color = inverse ? "black" : "white";
      if (!node.image) {
        geometry.setAttribute("fill", color);
        geometry.setAttribute("fill-opacity", String(parseInt((node.shape.color ?? "#ffffffff").slice(7,9) || "ff", 16)/255));
        geometry.setAttribute("stroke", color);
        geometry.setAttribute("stroke-width", String(node.shape.line_width ?? 0));
        geometry.setAttribute("stroke-opacity", String(parseInt((node.shape.line_color ?? "#000000ff").slice(7,9) || "ff", 16)/255));
        return;
      }
      const resource = options.resolveResource(node.image.resource);
      if (!resource) { geometry.removeAttribute("href"); options.onMissing?.(node.id, node.image.resource); return; }
      const rect = node.loader ? globalThis.APMMScene.loaderRect(node.rect, resource, node.loader) : {x:0,y:0,width:node.rect.width,height:node.rect.height};
      for (const [key,value] of Object.entries(rect)) geometry.setAttribute(key,String(value));
      geometry.setAttribute("href", options.assetUrl(resource.path));
      let filter = definition.querySelector("filter");
      if (!filter) {
        filter = svg("filter", {id: id+"-color", "color-interpolation-filters": "sRGB"});
        const value = inverse ? 0 : 1;
        filter.append(svg("feColorMatrix", {type:"matrix", values:"0 0 0 0 "+value+" 0 0 0 0 "+value+" 0 0 0 0 "+value+" 0 0 0 1 0"}));
        definition.append(filter);
      }
      geometry.setAttribute("filter", "url(#"+id+"-color)");
    }
    /** 功能：释放遮罩定义及图片引用。入参：无。返回：无。异常：无。 */
    function dispose() { disposed = true; geometry.removeAttribute("href"); definition.remove(); element.style.maskImage=""; delete element.dataset.maskNodeId; }
    refresh();
    return {refresh, dispose};
  }
  globalThis.APMMSceneMasks = {apply, rounded};
})();
