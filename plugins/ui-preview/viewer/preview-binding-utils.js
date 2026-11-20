/* 用途：提供官方节点查找、文本、资源与模板绑定工具。作者：待填写。修改记录：2026-11-17，补齐官方品质、颜色、富文本和公共背景。 */
(function () {
  "use strict";
  /** 功能：按名称查找指定子树。入参：节点、名称和可选根节点。返回：匹配节点数组。异常：无。 */
  function named(nodes, name, root) { return nodes.filter(n => n.name === name && (!root || n.id === root.id || n.id.startsWith(root.id + "/"))); }
  /** 功能：取得子树中的首个节点。入参：节点、名称及根。返回：节点或空。异常：无。 */
  function one(nodes, name, root) { return named(nodes, name, root)[0]; }
  /** 功能：过滤官方富文本控制标记。入参：官方文本。返回：可读文本。异常：无。 */
  function plain(value) { return String(value ?? "").replace(/\[(?:\/?(?:color|size|b|i|u|url|sup|sub)(?:=[^\]]*)?)\]/gi, ""); }
  /** 功能：绑定子树中的同名文本。入参：节点、名称、文本及根。返回：无。异常：无。 */
  function text(nodes, name, value, root) { for (const n of named(nodes, name, root)) if (n.text) { n.text.content = plain(value);
      if (n.text.ubb) n.text.rich_content = String(value ?? ""); else delete n.text.rich_content;
      delete n.text_override; } }
  /** 功能：隐藏没有账号依据的显示。入参：节点、名称及根。返回：无。异常：无。 */
  function hide(nodes, names, root) { for (const name of names) for (const n of named(nodes, name, root)) n.visible = false; }
  /** 功能：绑定精确资源及官方偏移。入参：节点、名称、槽位、根及偏移。返回：无。异常：无，缺失由渲染器诊断。 */
  function image(nodes, name, slot, root, offset) {
    for (const n of named(nodes, name, root)) {
      if (!slot || slot.startsWith("V")) { delete n.image; n.preview_missing = "本地没有可用的官方静态资源"; continue; }
      n.image = {resource: "external:" + slot}; n.binding = {application_slot:slot, table:"preview_catalog"};
      if (offset) n.loader = {...n.loader, custom_offset:offset, custom_scale:[1,1]};
    }
  }
  /** 功能：选择对象对应的官方皮肤字段。入参：皮肤、字段、查看状态。返回：精确槽位。异常：无。 */
  function skinField(config, field, state) { return config?.[state.sfw ? "sfw" + field[0].toUpperCase() + field.slice(1) : field] || config?.[field]; }
  /** 功能：按标识读取目录对象。入参：对象数组和标识。返回：对象或空。异常：无。 */
  function row(rows, id) { return rows?.find(r => r.id === String(id)); }
  /** 功能：按原名单顺序筛选搜索与官方模式。入参：列表和状态。返回：筛选列表。异常：无。 */
  function filter(rows, state) {
    const query = String(state.query ?? "").trim().toLocaleLowerCase();
    return rows.filter(r => (!query || (r.name + " " + r.id + " " + (r.description ?? "")).toLocaleLowerCase().includes(query)) &&
      (!["PVE","PVP"].includes(state.modeFilter) || (r.config.galleryShowMode ?? ["PVE","PVP"]).includes(state.modeFilter)));
  }
  /** 功能：保存虚拟列表的官方模板而不实例化全部对象。入参：场景、列表、行及类型。返回：无。异常：缺少官方模板。 */
  function list(scene, node, rows, kind, state, extra = {}) {
    if (!node) return;
    const id = scene.preview_templates[node.id];
    if (!id) throw Error("官方列表模板缺失：" + node.id);
    const blueprint = scene.nodes.filter(n => n.id === id || n.id.startsWith(id + "/"));
    node.virtual = {rows, kind, state, blueprint, root:id, ...extra};
    node.clip = true; node.scrollable = true;
  }
  /** 功能：删除虚拟列表及未绑定列表的模板实例。入参：场景。返回：无。异常：无。 */
  function prune(scene) {
    const removed = new Set();
    for (const n of scene.nodes) if (n.list) {
      for (const child of n.children) for (const x of scene.nodes) if (x.id === child || x.id.startsWith(child + "/")) removed.add(x.id);
      const id = scene.preview_templates[n.id];
      if (id) for (const x of scene.nodes) if (x.id === id || x.id.startsWith(id + "/")) removed.add(x.id);
      n.children = [];
    }
    scene.nodes = scene.nodes.filter(n => !removed.has(n.id));
  }
  /** 功能：显示官方名称，未公开名称只显示状态与标识。入参：目录对象。返回：显示文本。异常：无。 */
  function label(row) { return row?.name || (row?.previewAvailability?.status === "unreleased" ? "官方暂未发布（ID " + row.id + "）" : ""); }
  globalThis.APMMPreviewUtils = {named,one,plain,text,hide,image,skinField,row,filter,list,prune,label};
})();
