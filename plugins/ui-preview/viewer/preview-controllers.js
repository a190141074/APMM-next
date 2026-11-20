/* 用途：解释官方控制器页面标识及属性联动。作者：待填写。修改记录：2026-11-17，切换控制器时恢复官方父级尺寸关系。 */
(function () {
  "use strict";
  /** 功能：按页面标识选择官方控制器。入参：节点、控制器名称及页面标识。返回：无。异常：控制器或页面不存在。 */
  function select(node, name, page) {
    const controller = node?.controllers?.find(c => c.name === name);
    if (!controller) return false;
    if (!controller.pages.some(p => p.id === String(page))) throw Error("官方控制器页面不存在：" + node.name + "." + name + "/" + page);
    controller.selected = String(page); return true;
  }
  /** 功能：显式把页面索引转换为标识。入参：节点、控制器名称和索引。返回：无。异常：索引越界。 */
  function selectIndex(node, name, index) {
    const controller = node?.controllers?.find(c => c.name === name);
    if (!controller) return false;
    if (!controller.pages[index]) throw Error("官方控制器索引越界：" + name);
    return select(node, name, controller.pages[index].id);
  }
  /** 功能：生成控制器对应的语义路由。入参：组件、控制器及页面标识。返回：路由补丁。异常：无。 */
  function route(node, controller, page, previewPage) {
    const name = controller.name;
    if (previewPage === "NewGameLibrary" && node.id === "root" && name === "label") return {category: {"8":"home","0":"cards","2":"lands","3":"maps","5":"relics","6":"events"}[page]};
    if (previewPage === "Hero" && node.id === "root" && name === "MaterialType") return {heroTab: {"0":"profile","3":"bond","4":"skins","5":"emoji"}[page], subpage:"detail"};
    if (previewPage === "Hero" && node.id === "root" && name === "tab") return {subpage: page === "1" ? "detail" : "list"};
    if (node.name === "Com_main" && name === "tab") return {mapTab: {"0":"all","1":"monsters","2":"relics","3":"cards","4":"lands","5":"events"}[page]};
    if (node.name === "com_TabMap" && name === "Iscom") return {group: page === "1" ? "common" : "exclusive"};
    if (node.name === "com_File" && name === "tab") return {fileTab: page};
    return {};
  }
  /** 功能：在控制器重置几何后恢复官方父级尺寸关系。入参：节点与父节点。返回：无。异常：无，未支持的关系继续保留提取诊断。 */
  function parentLayout(node, owner) {
    if (!node.gear_base || !owner?.source_size) return;
    const current = [owner.width, owner.height];
    for (const relation of node.relations ?? []) {
      if (relation.target_index !== -1) continue;
      for (const rule of relation.rules) for (const kind of rule.type === 24 ? [14, 15] : [rule.type]) {
        const axis = kind <= 6 || kind === 14 ? 0 : 1;
        const old = owner.source_size[axis], size = current[axis], delta = size - old, ratio = old ? size / old : 0;
        const position = axis === 0 ? "x" : "y", dimension = axis === 0 ? "width" : "height";
        if (kind >= 0 && kind <= 13) {
          const index = axis === 0 ? kind : kind - 7;
          const anchor = [0, .5, 1, .5, 0, .5, 1][index], edge = [0, 0, 0, .5, 1, 1, 1][index];
          const pivot = node.pivot_anchor ? (node.pivot?.[axis] ?? 0) : 0;
          if (rule.percent) {
            const minimum = node[position] - pivot * node[dimension];
            node[position] = (minimum + edge * node[dimension]) * ratio - edge * node[dimension] + pivot * node[dimension];
          } else node[position] += delta * anchor;
        } else if (kind === 14 || kind === 15) node[dimension] = Math.max(0, rule.percent ? node[dimension] * ratio : node[dimension] + delta);
      }
    }
  }
  /** 功能：应用属性规则、分组可见性及按钮选择联动。入参：节点列表、路由、页面及父级上下文。返回：节点索引。异常：非法页面被忽略。 */
  function apply(nodes, state, previewPage, context = []) {
    const lookup = new Map([...context, ...nodes].map(n => [n.id, n]));
    for (const node of nodes) for (const [index, controller] of (node.controllers ?? []).entries()) {
      const page = state.controllers?.[node.id + ":" + index];
      if (page !== undefined && controller.pages.some(p => p.id === page)) controller.selected = page;
    }
    for (const node of nodes) {
      const button=node.controller_button, owner=lookup.get(button?.owner ?? node.parent);
      const linked=owner?.controllers?.[button?.index];
      if(linked && button.page!=null) {
        node.selected=linked.selected===button.page;
        const visual=node.controllers?.find(c=>c.name==="button");
        const page=visual?.pages.find(p=>p.name===(node.selected?"down":"up"));
        if(page)visual.selected=page.id;
      }
    }
    for (const node of nodes) {
      const owner = lookup.get(node.parent), controllers = owner?.controllers ?? [];
      const base = node.gear_base;
      if (base) {
        const inherited = !node.explicit_size ? {width: node.source_size?.[0] ?? node.width, height: node.source_size?.[1] ?? node.height} : null;
        Object.assign(node, base);
        // 兼容早期版本二模板：当时在读取包内默认尺寸前保存了零值。
        if (inherited) for (const key of ["width", "height"]) {
          if (base[key] === 0 && inherited[key] > 0) node[key] = inherited[key];
        }
      }
      let display = true, second;
      for (const gear of node.gears ?? []) {
        const selected = controllers[gear.controller]?.selected;
        if (gear.kind === 0 || gear.kind === 8) {
          const allowed = gear.controller < 0 || !gear.pages.length || gear.pages.includes(selected);
          if (gear.kind === 0) display = allowed; else second = [allowed, gear.condition];
        } else {
          Object.assign(node, gear.states[selected] ?? gear.default);
          const percent = gear.percentages?.[selected] ?? gear.percent_default;
          if (percent && owner) { node.x = percent[0] * owner.rect.width; node.y = percent[1] * owner.rect.height; }
        }
      }
      parentLayout(node, owner);
      if (second) display = second[1] === 0 ? display && second[0] : display || second[0];
      node.visible = node.visible !== false && display && !node.preview_hidden;
      const pivot = node.pivot ?? [0,0];
      node.rect = {x: node.x - (node.pivot_anchor ? pivot[0] * node.width : 0), y: node.y - (node.pivot_anchor ? pivot[1] * node.height : 0), width: node.width, height: node.height};
      if (node.text) {
        if (node.text_override !== undefined) node.text.content = node.text_override ?? "";
        if (node.font_size_override !== undefined) node.text.font_size = node.font_size_override;
        if (node.color) node.text.color = node.color;
      }
      const button = node.controller_button;
      if (button?.index >= 0) {
        const controller = lookup.get(button.owner ?? node.parent)?.controllers?.[button.index];
        if (controller?.pages.some(p => p.id === button.page)) {
          node.action = {kind:"controller", owner:button.owner ?? node.parent, index:button.index, page:button.page, route:route(lookup.get(button.owner ?? node.parent), controller, button.page, previewPage)};
          node.selected = controller.selected === button.page;
        }
      }
    }
    for (const node of nodes) {
      let current = node, guard = new Set();
      while (current.group_index >= 0 && !guard.has(current.id)) {
        guard.add(current.id);
        const parent = lookup.get(current.parent);
        current = lookup.get(parent?.children[current.group_index]);
        if (!current) break;
        node.visible = node.visible && current.visible;
      }
    }
    return lookup;
  }
  globalThis.APMMPreviewControllers = {select, selectIndex, apply};
})();
