/* 用途：从相对脚本加载完整离线模板，不依赖网络或文件接口。作者：待填写。修改记录：2026-11-16，新增目录包适配。 */
(function(){
  "use strict";
  const cached=new Map();
  /** 功能：验证能力版本并按需载入页面。入参：官方页面名。返回：异步会话。异常：版本、名单或脚本缺失。 */
  async function load(page){
    const manifest=globalThis.APMM_PREVIEW_MANIFEST;
    if(manifest?.schema!=="apmm.preview-bundle"||manifest.version!==2)throw Error("需要完整目录包版本 2。");
    const entry=manifest.pages.find(r=>r.page===page);if(!entry||!/^pages\/[a-zA-Z]+\.js$/.test(entry.path))throw Error("目录包未包含页面："+page);
    if(!cached.has(page))cached.set(page,new Promise((resolve,reject)=>{
      const script=document.createElement("script");script.src=entry.path;
      script.onload=()=>{script.remove();const session=globalThis.APMM_PREVIEW_PAGES?.[page];if(session?.scene.preview_data_version!==2)reject(Error("页面缺少完整目录能力："+page));else resolve(session);};
      script.onerror=()=>{script.remove();cached.delete(page);reject(Error("页面文件无法读取："+entry.path));};document.head.append(script);
    }));
    return cached.get(page);
  }
  globalThis.APMMPreviewBundle={load};
})();
