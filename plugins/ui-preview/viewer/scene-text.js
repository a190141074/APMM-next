/* 用途：安全渲染官方 UBB 文本及内联颜色。作者：待填写。修改记录：2026-11-17，保留官方数值强调且不执行外部标记。 */
(function () {
  "use strict";
  /** 功能：将受支持的官方标记转换为受限样式。入参：标签和参数。返回：CSS 属性。异常：无，无效参数不生效。 */
  function style(tag, value) {
    if (tag === "color" && /^#[a-f\d]{6}([a-f\d]{2})?$/i.test(value ?? "")) return {color: value};
    if (tag === "size" && /^\d{1,3}$/.test(value ?? "")) return {fontSize: Math.min(256, Math.max(1, Number(value))) + "px"};
    return {b: {fontWeight: "bold"}, i: {fontStyle: "italic"}, u: {textDecoration: "underline"}, sup: {verticalAlign: "super", fontSize: "smaller"}, sub: {verticalAlign: "sub", fontSize: "smaller"}}[tag] ?? {};
  }
  /** 功能：安全组装官方富文本的节点。入参：文本容器和文本配置。返回：无。异常：无。 */
  function render(label, text) {
    const raw = String(text.rich_content ?? text.content ?? "");
    const content = text.template ? raw.replace(/{[^{}=]+=([^{}]*)}/g,"$1") : raw;
    if (!text.ubb) { label.textContent = content; return; }
    const root = document.createElement("span"), stack = [{tag: "", node: root}];
    // 富文本只占一个弹性项目，避免内联数值被容器的纵向布局拆成多行。
    root.style.display = "block";
    const tokens = /\[(\/?)(color|size|b|i|u|url|sup|sub)(?:=([^\]]*))?\]/gi;
    let previous = 0, match;
    while ((match = tokens.exec(content))) {
      stack.at(-1).node.append(document.createTextNode(content.slice(previous, match.index)));
      const tag = match[2].toLowerCase();
      if (match[1]) {
        const index = stack.findLastIndex(item => item.tag === tag);
        if (index > 0) stack.length = index;
      } else {
        const node = document.createElement("span");
        Object.assign(node.style, style(tag, match[3]));
        stack.at(-1).node.append(node); stack.push({tag, node});
      }
      previous = tokens.lastIndex;
    }
    stack.at(-1).node.append(document.createTextNode(content.slice(previous)));
    label.replaceChildren(root);
  }
  globalThis.APMMSceneText = {render};
})();
