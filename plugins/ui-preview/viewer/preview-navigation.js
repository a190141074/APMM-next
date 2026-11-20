/* 用途：在离线快照册中保持查看对象与返回历史。作者：待填写。修改记录：2026-11-16，新增安全相对导航。 */
(function () {
  "use strict";
  /** 功能：生成字段顺序无关的状态键。入参：查看状态。返回：稳定键。异常：不可序列化。 */
  function key(state) { return JSON.stringify(Object.fromEntries(Object.entries(state ?? {}).sort(([a], [b]) => a.localeCompare(b)))); }
  /** 功能：确定有依据的已导出目标，未导出内容不猜测。入参：快照册、当前条目、操作与历史。返回：目标或空。异常：无。 */
  function target(book, current, action, history) {
    if (action.kind === "back") return book.find(entry => entry.id === history.at(-1)) ?? book.find(entry => entry.page === "Home");
    const page = action.page ?? current.page;
    let entries = book.filter(entry => entry.page === page && /^\.\.\/[a-f0-9]{20}\/viewer\.html$/.test(entry.path));
    if (action.viewState) return entries.find(entry => key(entry.viewState) === key(action.viewState));
    if (action.targetKind) entries = entries.filter(entry => entry.viewState?.canonical?.startsWith(action.targetKind === "Event" ? "UT_Event_" : "UT_HandCard_"));
    // 默认入口优先采用主页面，避免导出顺序把角色入口直接带入详情状态。
    return entries.find(entry => key(entry.viewState) === key(current.viewState)) ?? entries.find(entry => !entry.viewState?.detail) ?? entries[0];
  }
  /** 功能：为单个离线页面创建导航协调器。入参：快照册、当前标识与提示函数。返回：导航函数。异常：无，存储不可用时降级本页历史。 */
  function create(book, id, unavailable) {
    const current = book.find(entry => entry.id === id);
    const storageKey = "apmm-preview-history:" + book.map(entry => entry.id).sort().join(",");
    let history = [];
    try { history = JSON.parse(sessionStorage.getItem(storageKey) ?? "[]"); if (!Array.isArray(history)) history = []; } catch { history = []; }
    /** 功能：跳转已导出目标并安全更新返回栈。入参：操作。返回：无。异常：导航不可用显示提示。 */
    return function follow(action) {
      const found = current && target(book, current, action, history);
      if (!found || !/^\.\.\/[a-f0-9]{20}\/viewer\.html$/.test(found.path)) { unavailable(); return; }
      if (action.kind === "back") history.pop(); else history.push(id);
      try { sessionStorage.setItem(storageKey, JSON.stringify(history.slice(-96))); } catch { /* 无法保存历史时仍允许只读页面导航。 */ }
      location.href = found.path;
    };
  }
  globalThis.APMMPreviewNavigation = { create, target, key };
})();
