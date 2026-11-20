/* 用途：按官方 RGBA 颜色逐通道着色纹理并管理滤镜生命周期。作者：待填写。修改记录：2026-11-17，恢复品质色环与原版图片颜色。 */
(function () {
  "use strict";
  let sequence = 0;
  const namespace = "http://www.w3.org/2000/svg";
  /** 功能：创建 SVG 节点并赋予属性。入参：标签名和属性。返回：节点。异常：浏览器不支持 SVG。 */
  function svg(name, attributes = {}) {
    const node = document.createElementNS(namespace, name);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
    return node;
  }
  /** 功能：为单个画布管理可复用的颜色滤镜。入参：画布。返回：着色和释放接口。异常：无。 */
  function create(canvas) {
    const owner = "apmm-tint-" + ++sequence, filters = new Map();
    const root = svg("svg", {width: 0, height: 0, "aria-hidden": "true"}), defs = svg("defs");
    root.style.position = "absolute"; root.style.pointerEvents = "none";
    root.append(defs); canvas.append(root);
    /** 功能：将纹理的各颜色通道乘以官方颜色。入参：图片元素和十六进制 RGBA。返回：无。异常：无，无效颜色按白色处理。 */
    function apply(image, color) {
      const match = /^#([a-f\d]{6})([a-f\d]{2})?$/i.exec(color ?? "#ffffffff");
      const rgb = match?.[1].toLowerCase() ?? "ffffff";
      image.style.opacity = String(parseInt(match?.[2] ?? "ff", 16) / 255);
      if (rgb === "ffffff") { image.style.filter = ""; return; }
      if (!filters.has(rgb)) {
        const id = owner + "-" + rgb, filter = svg("filter", {id, "color-interpolation-filters": "sRGB"});
        const transfer = svg("feComponentTransfer");
        for (const [index, channel] of ["R", "G", "B"].entries()) transfer.append(svg("feFunc" + channel, {type: "linear", slope: parseInt(rgb.slice(index * 2, index * 2 + 2), 16) / 255}));
        filter.append(transfer); defs.append(filter); filters.set(rgb, id);
      }
      image.style.filter = "url(#" + filters.get(rgb) + ")";
    }
    /** 功能：移除属于当前画布的滤镜。入参：无。返回：无。异常：无。 */
    function dispose() { root.remove(); filters.clear(); }
    return {apply, dispose};
  }
  globalThis.APMMSceneTint = {create};
})();
