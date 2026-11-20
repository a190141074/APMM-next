/* 用途：渲染可迁移 scene.json 的静态画布，并在节点、页面和插件卸载时释放所属资源。 */
(function () {
  "use strict";
  /** 功能：验证场景版本、几何和层级。入参：场景对象。返回：原对象。异常：格式或资源路径无效。 */
  function validate(scene) {
    if (scene?.schema !== "apmm.ui-scene" || scene.schema_version !== 1) throw Error("不支持的场景格式或版本。");
    if (![scene.canvas?.width, scene.canvas?.height].every(v => Number.isFinite(v) && v > 0 && v <= 32768)) throw Error("画布尺寸无效。");
    if (!Array.isArray(scene.nodes) || scene.nodes.length > 12000 || !Array.isArray(scene.root_ids)) throw Error("节点数量或根节点无效。");
    const nodes = new Map();
    for (const node of scene.nodes) {
      if (typeof node.id !== "string" || nodes.has(node.id)) throw Error("节点标识重复或无效。");
      const rect = node.rect;
      if (!rect || ![rect.x, rect.y, rect.width, rect.height, node.rotation ?? 0, node.opacity ?? 1, ...(node.scale ?? [1, 1]), ...(node.pivot ?? [0, 0]), ...(node.skew ?? [0, 0])].every(Number.isFinite) || rect.width < 0 || rect.height < 0) throw Error("节点几何无效。");
      if (!Array.isArray(node.children)) throw Error("节点缺少子节点列表。");
      if (["scale", "pivot", "skew"].some(key => node[key] !== undefined && (!Array.isArray(node[key]) || node[key].length !== 2))) throw Error("节点二维变换无效。");
      if (node.loader && (![0, 1, 2, 3, 4, 5].includes(node.loader.fill) || ![0, 1, 2].includes(node.loader.align) || ![0, 1, 2].includes(node.loader.vertical_align))) throw Error("装载器参数无效。");
      if (node.loader?.custom_offset !== undefined && (!Array.isArray(node.loader.custom_offset) || node.loader.custom_offset.length !== 2 || !node.loader.custom_offset.every(v => Number.isFinite(v) && Math.abs(v) <= 32768))) throw Error("官方偏移无效。");
      if (node.loader?.custom_scale !== undefined && (!Array.isArray(node.loader.custom_scale) || node.loader.custom_scale.length !== 2 || !node.loader.custom_scale.every(v => Number.isFinite(v) && v > 0 && v <= 100))) throw Error("官方缩放无效。");
      nodes.set(node.id, node);
    }
    const seen = new Set();
    /** 功能：核验父子关系和循环。入参：节点标识、父标识和深度。返回：无。异常：层级无效。 */
    function visit(id, parent, depth) {
      const node = nodes.get(id);
      if (node?.mask && (!node.children.includes(node.mask.node_id) || typeof node.mask.reversed !== "boolean")) throw Error("场景遮罩引用无效。");
      if (!node || node.parent !== parent || seen.has(id) || depth > 96) throw Error("场景层级不完整或包含循环。");
      seen.add(id);
      node.children.forEach(child => visit(child, id, depth + 1));
    }
    scene.root_ids.forEach(id => visit(id, null, 0));
    if (seen.size !== nodes.size) throw Error("场景包含未连接的节点。");
    for (const resource of Object.values(scene.resources ?? {})) {
      if (![resource.width, resource.height].every(v => Number.isFinite(v) && v > 0 && v <= 32768)) throw Error("素材尺寸无效。");
      if (typeof resource.path !== "string" || !/^[a-zA-Z0-9_./-]+$/.test(resource.path) || resource.path.startsWith("/") || resource.path.split("/").some(v => !v || v === "." || v === "..")) throw Error("素材必须使用安全的相对路径。");
    }
    for (const font of Object.values(scene.fonts ?? {})) {
      if (!/^(fonts|assets)\/[a-f0-9]+\.(ttf|otf|woff|woff2)$/.test(font.path) || !/^apmm-font-[a-f0-9]+$/.test(font.family)) throw Error("字体路径或家族标识无效。");
    }
    return scene;
  }
  /** 功能：计算官方装载器图片位置。入参：容器矩形、图片尺寸和装载器。返回：局部矩形。异常：无，调用前需验证尺寸。 */
  function loaderRect(rect, resource, loader) {
    if (loader.auto_size) return { x: 0, y: 0, width: resource.width, height: resource.height };
    let sx = 1, sy = 1;
    if (loader.fill) {
      sx = rect.width / resource.width; sy = rect.height / resource.height;
      if (loader.fill === 1) sx = sy = Math.min(sx, sy);
      else if (loader.fill === 2) sx = sy;
      else if (loader.fill === 3) sy = sx;
      else if (loader.fill === 5) sx = sy = Math.max(sx, sy);
      if (loader.shrink_only) { sx = Math.min(1, sx); sy = Math.min(1, sy); }
    }
    const width = resource.width * sx, height = resource.height * sy;
    const offset = loader.custom_offset ?? [0, 0];
    // 当前客户端的 GLoader 用自定义偏移覆盖对齐位置，并将配置的纵坐标取反。
    if (offset[0] !== 0 || offset[1] !== 0) {
      const scale = loader.custom_scale ?? [1, 1];
      return { x: offset[0], y: -offset[1], width: width * scale[0], height: height * scale[1] };
    }
    return { width, height, x: (rect.width - width) * [0, 0.5, 1][loader.align ?? 0],
      y: (rect.height - height) * [0, 0.5, 1][loader.vertical_align ?? 0] };
  }
  /** 功能：创建一个静态预览画布。入参：容器、场景和地址及选中回调。返回：控制器。异常：数据或 DOM 无效。 */
  function create(host, scene, options = {}) {
    validate(scene);
    const viewport = document.createElement("div");
    viewport.className = "ui-scene-viewport";
    const space = document.createElement("div");
    space.className = "ui-scene-space";
    const canvas = document.createElement("div");
    canvas.className = "ui-scene-canvas";
    Object.assign(canvas.style, { width: scene.canvas.width + "px", height: scene.canvas.height + "px" });
    viewport.append(space); space.append(canvas); host.replaceChildren(viewport);
    const elements = new Map();
    const nodes = new Map(scene.nodes.map(n => [n.id, n]));
    const imageRecords = new Map(), lists = new Map(), visibility = new Map(), masks = new Map();
    const unreleased = new Set((scene.preview_unreleased_resources ?? []).map(row => row.resource));
    const tint = globalThis.APMMSceneTint.create(canvas);
    const listScroll = structuredClone(options.view?.listScroll ?? {});
    let interaction = options.interaction ?? "inspect";
    const assetUrl = options.assetUrl ?? (path => path);
    let selected, zoom = 1, disposed = false;
    const loadedFonts = new Map(), nodeFonts = new Map();
    const maskOwners = new Map();
    const observer = typeof IntersectionObserver === "function" ? new IntersectionObserver(entries => {
      if (disposed) return;
      for (const entry of entries) {
        const id = entry.target.dataset.nodeId, record = imageRecords.get(id);
        if (record && record.active !== entry.isIntersecting) {
          record.active = entry.isIntersecting;
          if (record.active) paintImage(id, record.image, record.node);
          else { releaseImage(record); visibility.delete(id); }
        }
        const owner = maskOwners.get(id);
        if (owner && entry.isIntersecting && !masks.has(id)) masks.set(id, globalThis.APMMSceneMasks.apply(entry.target, owner, nodes, {assetUrl, resolveResource: key => options.resolveResource ? options.resolveResource(key) : scene.resources[key], onMissing: options.onMissing}));
        else if (owner && !entry.isIntersecting) { masks.get(id)?.dispose(); masks.delete(id); }
      }
    }, {root: viewport, rootMargin: "128px"}) : null;
    /** 仅为实际绘制的文本加载字体；虚拟行离屏后按使用计数释放字体。 */
    function useFont(id, font) {
      if (!font || disposed) return;
      const key = font.family + ":" + font.path;
      let record = loadedFonts.get(key);
      if (!record) {
        const face = new FontFace(font.family, "url(" + JSON.stringify(assetUrl(font.path)) + ")");
        record = {face, users: new Set()}; loadedFonts.set(key, record);
        document.fonts.add(face);
        // 加载完成后不重新登记字体，避免旧页面的异步结果把已释放的字体加回文档。
        face.load().catch(() => { if (!disposed && loadedFonts.get(key) === record) options.onMissing?.("字体", font.path); });
      }
      record.users.add(id); nodeFonts.set(id, key);
    }
    /** 撤销单个文本节点的字体所有权。 */
    function releaseFont(id) {
      const key = nodeFonts.get(id), record = loadedFonts.get(key);
      nodeFonts.delete(id);
      if (!record) return;
      record.users.delete(id);
      if (!record.users.size) { document.fonts.delete(record.face); loadedFonts.delete(key); }
    }
    /** 清除图片的所有浏览器资源引用，包含平铺与九宫格样式。 */
    function releaseImage(record) {
      if (!record) return;
      record.image.removeAttribute("src"); record.image.style.borderImageSource = "";
      if (record.surface) { record.surface.style.backgroundImage = ""; record.surface.remove(); delete record.surface; }
      record.availability?.remove(); delete record.availability;
    }
    /** 功能：按覆盖资源刷新图片几何，不重建画布。入参：标识、图片元素和官方节点。返回：无。异常：无，资源缺失保留诊断。 */
    function paintImage(id, image, node) {
      const resource = options.resolveResource ? options.resolveResource(node.image.resource) : scene.resources[node.image.resource];
      const record = imageRecords.get(id);
      image.hidden = !resource;
      const parent = image.parentElement;
      parent?.classList.remove("ui-scene-missing", "ui-scene-unreleased");
      record.availability?.remove(); delete record.availability;
      if (!resource) {
        record.surface?.remove(); delete record.surface; image.removeAttribute("src");
        if (unreleased.has(node.image.resource)) {
          parent?.classList.add("ui-scene-unreleased");
          const label = document.createElement("span");
          label.className = "ui-scene-unreleased-label"; label.textContent = "官方暂未发布";
          label.setAttribute("role", "status"); label.title = node.image.resource;
          parent?.append(label); record.availability = label;
        } else { parent?.classList.add("ui-scene-missing"); options.onMissing?.(id, node.image.resource); }
        return;
      }
      const rect = node.rect, flip = node.image.flip ?? 0;
      tint.apply(image, node.color ?? node.image.color);
      const placed = node.loader ? loaderRect(rect, resource, node.loader) : { x: 0, y: 0, width: rect.width, height: rect.height };
      Object.assign(image.style, { left: placed.x + "px", top: placed.y + "px", width: placed.width + "px", height: placed.height + "px", borderStyle: "", borderWidth: "", borderImageSource: "", borderImageSlice: "", clipPath: "",
        transform: "scale(" + (flip === 1 || flip === 3 ? -1 : 1) + "," + (flip === 2 || flip === 3 ? -1 : 1) + ")" });
      const url = assetUrl(resource.path);
      const tiled = scene.resources[node.image.resource]?.scale_by_tile ?? resource.scale_by_tile;
      image.style.visibility = tiled ? "hidden" : "";
      if (tiled) {
        if (!record.surface) { record.surface = document.createElement("div"); record.surface.style.position = "absolute"; record.surface.style.pointerEvents = "none"; image.before(record.surface); }
        Object.assign(record.surface.style, {left: image.style.left, top: image.style.top, width: image.style.width, height: image.style.height, transform: image.style.transform,
          backgroundImage: 'url("' + url.replaceAll('"', "%22") + '")', backgroundRepeat: "repeat", backgroundSize: resource.width + "px " + resource.height + "px"});
        tint.apply(record.surface, node.color ?? node.image.color);
      } else { record.surface?.remove(); delete record.surface; }
      if (resource.scale9_grid && !node.loader) {
        const [x, y, w, h] = resource.scale9_grid;
        image.style.borderStyle = "solid";
        image.style.borderWidth = [y, resource.width - x - w, resource.height - y - h, x].map(v => v + "px").join(" ");
        image.style.borderImageSource = 'url("' + url.replaceAll('"', "%22") + '")';
        image.style.borderImageSlice = [y, resource.width - x - w, resource.height - y - h, x].join(" ") + " fill";
        image.src = "data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=";
      } else image.src = url;
      const fill = node.image.fill;
      if (fill?.method === 1) image.style.clipPath = "inset(0 " + (fill.origin === 0 ? (1 - fill.amount) * 100 : 0) + "% 0 " + (fill.origin === 1 ? (1 - fill.amount) * 100 : 0) + "%)";
      if (fill?.method === 2) image.style.clipPath = "inset(" + (fill.origin === 1 ? (1 - fill.amount) * 100 : 0) + "% 0 " + (fill.origin === 0 ? (1 - fill.amount) * 100 : 0) + "% 0)";
    }
    /** 功能：将点击关联到所属操作按钮或贴图来源。入参：节点标识和点击事件。返回：无。异常：由上层操作回调处理。 */
    function activate(id, event) {
      event.stopPropagation();
      let node = nodes.get(id);
      if (interaction === "browse") {
        let current = node;
        while (current) {
          if (current.action) { options.onAction?.(current.action); return; }
          current = nodes.get(current.parent);
        }
      }
      select(id); options.onSelect?.(id);
    }
    /** 功能：设置浏览与检查的命中范围，非交互背景不拦截按钮。入参：节点及元素。返回：无。异常：无。 */
    function pointer(node, el) {
      const source = node.image && (options.resolveResource ? options.resolveResource(node.image.resource) : scene.resources[node.image.resource]);
      const inspectable = interaction === "inspect" && node.parent !== null && node.touchable !== false;
      el.style.pointerEvents = inspectable || node.action || node.virtual || node.preview_input || node.preview_blocker ? "auto" : "none";
      if (node.action) el.style.cursor = "pointer";
    }
    /** 功能：构造一个原始层级节点。入参：节点标识及父元素。返回：无。异常：DOM 操作失败。 */
    function draw(id, parent) {
      const node = nodes.get(id);
      if (!node || node.visible === false) return null;
      const rect = node.rect;
      const el = document.createElement("div");
      el.className = "ui-scene-node";
      el.dataset.nodeId = id;
      if (node.preview_selected && !node.preview_native_selected) el.classList.add("ui-preview-selected");
      if (node.action) { el.setAttribute("role", "button"); el.tabIndex = 0; el.title = node.preview_label ?? node.name; el.setAttribute("aria-label", el.title); el.addEventListener("keydown", event => { if (["Enter", " "].includes(event.key)) { event.preventDefault(); activate(id, event); } }); }
      el.dataset.sourceVisible = String(node.visible !== false);
      Object.assign(el.style, { left: rect.x + "px", top: rect.y + "px", width: rect.width + "px", height: rect.height + "px",
        opacity: String(node.opacity ?? 1), transformOrigin: (node.pivot?.[0] ?? 0) * 100 + "% " + (node.pivot?.[1] ?? 0) * 100 + "%",
        transform: "rotate(" + (node.rotation ?? 0) + "deg) skew(" + (node.skew?.[0] ?? 0) + "deg," + (node.skew?.[1] ?? 0) + "deg) scale(" + (node.scale?.[0] ?? 1) + "," + (node.scale?.[1] ?? 1) + ")",
        display: node.visible === false ? "none" : "block", overflow: node.clip ? "hidden" : "visible" });
      if (node.grayed) el.style.filter = "grayscale(1)";
      pointer(node, el);
      el.addEventListener("click", event => activate(id, event));
      if (node.shape?.type && node.shape.supported !== false && node.shape.type <= 3) {
        const shape = node.shape;
        Object.assign(el.style, { backgroundColor: shape.color, border: shape.line_width + "px solid " + shape.line_color,
          borderRadius: shape.type === 2 ? "50%" : (shape.corners ?? [0]).map(v => v + "px").join(" ") });
        if (shape.type >= 3 && shape.points?.length) el.style.clipPath = "polygon(" + Array.from({ length: shape.points.length / 2 }, (_, i) => shape.points[i * 2] + "px " + shape.points[i * 2 + 1] + "px").join(",") + ")";
      }
      if (node.image) {
        const image = document.createElement("img");
        image.className = "ui-scene-image"; image.alt = ""; image.draggable = false;
        const record = { image, node, active: !observer };
        imageRecords.set(id, record);
        record.loaded = () => { if (!disposed && record.active && imageRecords.get(id) === record) visibility.set(id, globalThis.APMMPreviewVisibility?.inspect(image, options.resolveResource?.(node.image.resource) ?? scene.resources[node.image.resource], canvas, record.surface)); };
        record.failed = () => { if (!disposed && record.active && imageRecords.get(id) === record) { image.hidden = true; el.classList.add("ui-scene-missing"); options.onMissing?.(id, image.getAttribute("src")); } };
        image.addEventListener("load", record.loaded);
        image.addEventListener("error", record.failed);
        el.append(image);
        if (!observer) paintImage(id, image, node);
      }
      if (node.text) {
        const text = node.text, label = document.createElement(node.preview_input?"input":"div");
        if(node.preview_input){label.value=node.preview_input.value;label.setAttribute("aria-label",node.name);label.addEventListener("change",()=>options.onAction?.({kind:"filter",viewState:{[node.preview_input.field]:label.value}}));label.addEventListener("click",event=>event.stopPropagation());Object.assign(label.style,{background:"transparent",border:"0",outline:"0",padding:"0",pointerEvents:"auto"});}
        label.className = "ui-scene-text";
        if (!node.preview_input) globalThis.APMMSceneText.render(label, text);
        const font = scene.fonts?.[text.font_resource] ?? (scene.preview_data_version === 2 && !text.font ? Object.values(scene.fonts ?? {}).find(face => face.aliases?.includes("JingNanBoBoHei")) : undefined);
        if (font) { useFont(id, font); label.style.fontFamily = '"' + font.family + '", system-ui, sans-serif'; label.style.fontSynthesis = "none"; }
        Object.assign(label.style, { color: text.color, fontSize: (text.font_size ?? 14) + "px", fontWeight: text.bold ? "bold" : "normal", fontStyle: text.italic ? "italic" : "normal",
          textAlign: ["left", "center", "right"][text.align ?? 0], justifyContent: ["flex-start", "center", "flex-end"][text.vertical_align ?? 0],
          whiteSpace: text.single_line ? "pre" : "pre-wrap", letterSpacing: (text.letter_spacing ?? 0) + "px", lineHeight: (text.line_height ?? ((text.font_size ?? 14) + (text.line_spacing ?? 0))) + "px", paintOrder: "stroke fill",
          textDecoration: [text.underline ? "underline" : "", text.strikethrough ? "line-through" : ""].join(" ") });
        if (text.outline) label.style.webkitTextStroke = (text.outline.css_width ?? text.outline.width * 2) + "px " + text.outline.color;
        if (text.shadow) label.style.textShadow = text.shadow.x + "px " + text.shadow.y + "px 0 " + text.shadow.color;
        el.append(label);
      }
      elements.set(id, el); parent.append(el);
      if (node.mask) {
        maskOwners.set(id, node);
        if (!observer) masks.set(id, globalThis.APMMSceneMasks.apply(el, node, nodes, {assetUrl, resolveResource: key => options.resolveResource ? options.resolveResource(key) : scene.resources[key], onMissing: options.onMissing}));
      }
      if (node.image || node.mask) observer?.observe(el);
      if (node.preview_missing) { const missing = document.createElement("span"); missing.className = "ui-preview-unavailable"; missing.textContent = node.preview_missing; el.append(missing); }
      if (node.virtual) lists.set(id, globalThis.APMMPreviewLists.create(el, node, scene, { add: addNodes, remove: removeNodes, onScroll: rememberScroll, canDrag:()=>interaction==="browse" }, listScroll[id]));
      else for (const child of node.children) if (child !== node.mask?.node_id) draw(child, el);
      return el;
    }
    /** 功能：加入当前可见列表实例。入参：实例节点及容器。返回：根元素。异常：模板结构无效。 */
    function addNodes(items, parent) { for (const node of items) nodes.set(node.id,node); return draw(items[0].id,parent); }
    /** 功能：清除离屏实例的图片及索引。入参：实例节点。返回：无。异常：无。 */
    function removeNodes(items) {
      for (const node of items) {
        const id = node.id, record = imageRecords.get(id);
        const element = elements.get(id); if (element) observer?.unobserve(element);
        lists.get(id)?.dispose(); lists.delete(id);
        masks.get(id)?.dispose(); masks.delete(id); maskOwners.delete(id);
        if (record) {
          record.image.removeEventListener("load", record.loaded); record.image.removeEventListener("error", record.failed);
          releaseImage(record); imageRecords.delete(id);
        }
        releaseFont(id); elements.delete(id); visibility.delete(id); nodes.delete(id);
      }
    }
    /** 功能：保存列表滚动，不影响资源身份。入参：列表标识和位置。返回：无。异常：无。 */
    function rememberScroll(id, value) { listScroll[id] = value; }
    for (const id of scene.root_ids) draw(id, canvas);
    /** 功能：设置缩放并同步滚动范围。入参：比例。返回：实际比例。异常：无。 */
    function setZoom(value) {
      if (disposed) return zoom;
      zoom = Math.min(4, Math.max(0.05, value));
      canvas.style.transform = "scale(" + zoom + ")";
      space.style.width = scene.canvas.width * zoom + "px";
      space.style.height = scene.canvas.height * zoom + "px";
      return zoom;
    }
    /** 功能：适配当前可用窗口。入参：无。返回：缩放比例。异常：无。 */
    function fit() { return disposed ? zoom : setZoom(Math.min((host.clientWidth - 24) / scene.canvas.width, (host.clientHeight - 24) / scene.canvas.height)); }
    /** 功能：标记选中节点。入参：节点标识。返回：无。异常：无。 */
    function select(id) { elements.get(selected)?.classList.remove("ui-scene-selected"); selected = id; elements.get(id)?.classList.add("ui-scene-selected"); }
    /** 功能：显示或隐藏序列化的隐藏节点。入参：是否显示。返回：无。异常：无。 */
    function showHidden(show) { for (const [id, el] of elements) if (nodes.get(id).visible === false) el.style.display = show ? "block" : "none"; }
    /** 功能：释放画布和节点监听。入参：无。返回：无。异常：无。 */
    function dispose() {
      if (disposed) return;
      disposed = true;
      observer?.disconnect();
      for (const list of [...lists.values()]) list.dispose(); lists.clear();
      for (const mask of masks.values()) mask.dispose(); masks.clear();
      for (const record of imageRecords.values()) {
        record.image.removeEventListener("load", record.loaded); record.image.removeEventListener("error", record.failed);
        releaseImage(record);
      }
      imageRecords.clear(); visibility.clear(); nodes.clear(); elements.clear(); maskOwners.clear();
      for (const record of loadedFonts.values()) document.fonts.delete(record.face);
      loadedFonts.clear(); nodeFonts.clear(); tint.dispose();
      canvas.replaceChildren(); space.replaceChildren(); viewport.replaceChildren(); host.replaceChildren();
      scene = null; options = {};
    }
    /** 功能：在相同节点上更新原版或覆盖资源。入参：无。返回：无。异常：无。 */
    function refreshResources() { for (const mask of masks.values()) mask.refresh(); for (const [id, record] of imageRecords) if (record.active) paintImage(id, record.image, record.node); }
    /** 功能：切换点击模式。入参：浏览或检查模式。返回：无。异常：无。 */
    function setInteraction(mode) { interaction = mode; for (const [id, el] of elements) pointer(nodes.get(id), el); }
    /** 功能：高亮明确替换的位置。入参：节点标识列表。返回：无。异常：无。 */
    function highlight(ids) { const wanted = new Set(ids); for (const [id, el] of elements) el.classList.toggle("ui-mod-applied", wanted.has(id)); }
    /** 功能：保存画布缩放与滚动位置。入参：无。返回：视图快照。异常：无。 */
    function getView() { return { zoom, scrollLeft: viewport.scrollLeft, scrollTop: viewport.scrollTop, listScroll: structuredClone(listScroll) }; }
    /** 功能：恢复有效的查看位置。入参：视图快照。返回：无。异常：无。 */
    function restoreView(view) { if (view && Number.isFinite(view.zoom)) { setZoom(view.zoom); viewport.scrollLeft = view.scrollLeft || 0; viewport.scrollTop = view.scrollTop || 0; } }
    /** 功能：读取当前实例节点。入参：节点标识。返回：节点或空。异常：无。 */
    function getNode(id) { return nodes.get(id); }
    /** 功能：重新核验透明像素和实际裁剪范围。入参：无。返回：图片可见性诊断。异常：无。 */
    function getVisibility() { return [...imageRecords].map(([id,r]) => ({id, slot:r.node.binding?.application_slot, ...globalThis.APMMPreviewVisibility?.inspect(r.image,options.resolveResource?.(r.node.image.resource)??scene.resources[r.node.image.resource],canvas,r.surface)})); }
    return { setZoom, fit, select, showHidden, dispose, refreshResources, setInteraction, highlight, getView, restoreView, getNode, getVisibility };
  }
  globalThis.APMMScene = { validate, create, loaderRect };
})();
