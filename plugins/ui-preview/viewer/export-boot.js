/* 用途：启动完整目录或兼容旧静态快照。作者：待填写。修改记录：2026-11-16，新增按需页面加载。 */
(async function(){
  "use strict";
  const host=document.getElementById("mod-viewer");if(!host)return;
  try {const session=globalThis.APMM_PREVIEW_MANIFEST?await globalThis.APMMPreviewBundle.load("Home"):globalThis.APMM_MOD_PREVIEW;globalThis.APMM_PREVIEW_INSTANCE=globalThis.APMMModViewer.mount(host,session);}
  catch(error){host.textContent="预览无法加载："+String(error);}
})();
