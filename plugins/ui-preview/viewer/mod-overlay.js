/* 用途：验证并解析独立 Mod 覆盖层，不改写官方场景。作者：待填写。修改记录：2026-11-16，新增版本化覆盖层。 */
(function () {
  "use strict";
  /** 功能：获取资源或节点明确声明的完整槽位。入参：场景和资源键。返回：槽位或空。异常：无。 */
  function slotFor(scene, key) {
    const r = scene.resources[key];
    return r?.application_slot ?? r?.source?.resource_name ?? r?.atlas_resource ?? scene.nodes.find(n => n.image?.resource === key && n.binding?.application_slot)?.binding.application_slot;
  }
  /** 功能：检查节点及其祖先是否可见。入参：节点和节点索引。返回：是否可见。异常：无。 */
  function visible(node, nodes) {
    let current = node, depth = 0;
    while (current && depth++ <= 96) { if (current.visible === false) return false; current = nodes.get(current.parent); }
    return depth <= 97;
  }
  /** 功能：校验会话并生成模式控制器。入参：版本化会话。返回：资源解析、模式和来源接口。异常：格式或槽位对应关系无效。 */
  function create(session) {
    if (session?.schema !== "apmm.mod-preview" || session.schema_version !== 1) throw Error("不支持的 Mod 预览格式。");
    const scene = globalThis.APMMScene.validate(session.scene);
    const overrides = session.overrides ?? {};
    globalThis.APMMScene.validate({ ...scene, resources: { ...scene.resources, ...overrides } });
    for (const [key, resource] of Object.entries(overrides)) {
      if (!/^[a-f0-9]{64}$/.test(resource.hash ?? "") || slotFor(scene, key) !== resource.application_slot) throw Error("Mod 覆盖层没有精确槽位依据。");
    }
    let mode = "current";
    const nodes = new Map(scene.nodes.map(n => [n.id, n]));
    /** 功能：解析当前模式的贴图。入参：资源键。返回：资源或空。异常：无。 */
    function resolve(key) { return mode === "current" && overrides[key] ? { ...scene.resources[key], ...overrides[key] } : scene.resources[key]; }
    /** 功能：切换原版与当前应用，不改变节点或坐标。入参：模式。返回：无。异常：模式无效。 */
    function setMode(next) { if (!["original", "current"].includes(next)) throw Error("预览模式无效。"); mode = next; }
    /** 功能：读取节点完整槽位与实际文件来源。入参：节点标识。返回：来源记录。异常：无。 */
    function source(id) {
      const node = typeof id === "object" ? id : nodes.get(id), key = node?.image?.resource;
      if (!key) return null;
      const slot = slotFor(scene, key);
      const observed = session.observations?.find(row => row.canonical === slot);
      return slot ? { nodeId: node.id, canonical: slot, mode, ...(observed ?? { status: "not-observed" }), overridden: mode === "current" && !!overrides[key] } : null;
    }
    /** 功能：列出可见的已替换节点。入参：无。返回：标识列表。异常：无。 */
    function appliedNodes() { return mode === "current" ? scene.nodes.filter(n => overrides[n.image?.resource] && visible(n, nodes)).map(n => n.id) : []; }
    return { resolve, setMode, source, appliedNodes, slotFor: key => slotFor(scene, key) };
  }
  globalThis.APMMModOverlay = { create, slotFor, visible };
})();
