# APMM 的 Wry 局部修复

基础版本为 crates.io 的 wry 0.55.1，保留原版本号、依赖声明、第三方源码和许可。
来源归档 wry-0.55.1.crate 的 SHA-256 为：

186f9871daa55fd9c016578b810d149de58367113db7fb72b462d2323ce19514

该摘要与应用原始 Cargo.lock 的校验值一致。原始许可见 LICENSE-APACHE、LICENSE-MIT 和 LICENSE.spdx。

原始 Windows 实现没有使用 InitializationScript.for_main_frame_only，导致 WebView2 向子框架执行 Tauri 的 IPC 初始化脚本。
src/webview2/mod.rs 仅增加一处适配调用，src/webview2/initialization_script.rs 在文档创建时以 window.top === window 检查保护主框架脚本。
此限制在密钥初始化之前生效，不通过删除 JavaScript 全局变量或等待 IPC 超时判断权限。
允许子框架执行的脚本逐字返回；主框架脚本在顶层条件块内执行，Tauri 原有闭包及 window 写入保持原样。
只有 Windows 实现发生变化；其余平台源码未修改。

定向验证：从应用根运行 node tools/test-wry-frame-scope.mjs。
该命令在 B 盘独立编译实际适配模块并通过 Node VM 执行生成脚本，不编译完整应用或启动 WebView。
原生 WebView 的主页面 IPC、子框架隔离与预览回归由应用原生验收另行验证。
