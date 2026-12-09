# APMM Next 归属与许可

APMM Next 自 0.4.26 起按 GNU Affero General Public License version 3（AGPL-3.0-only）分发；此前版本保留其发行时的许可。完整许可见 `LICENSE.txt`。

本项目参考 NapCatQQ-Desktop 的设置分组、字段布局、插件市场多资源安装卡片和页面切换体验；页面过渡在 APMM 路由上重新实现，保留 WAAPI、中断续接及减少动画支持。NapCatQQ-Desktop 由其贡献者维护，采用 GPL-3.0，来源为 https://github.com/NapNeko/NapCatQQ-Desktop 。JASM 用作模组管理体验参考。

历史兼容代码、应用图标与吸猫动画来自旧 APMM。第三方库及 vendored 源码保留各自版权和原有许可，完整依赖声明见 `THIRD_PARTY_NOTICES.md`。宿主的 AGPL-3.0-only 声明不替代第三方独立许可。Microsoft WebView2 加载器按照其原有运行库条款分发。

固定依赖 Wry 0.55.1 的 Windows 初始化入口包含本项目的局部修复，落实脚本仅在主框架执行的限制。原版本、其余平台行为及 Apache-2.0 OR MIT 许可保留，改动和来源归档摘要见源码 `vendor/wry/APMM-PATCH.md`。

游戏素材不包含在源代码仓库和程序发行包中，用户从自己的游戏安装提取。发布程序时同步提供对应版本源代码及构建说明。

诊断、存储分类、持久恢复与元数据编辑的部分流程思路参考 cc-switch（本地许可 MIT）；插件/图片生命周期故障和响应测量方法参考 d3dxSkinManage-Plus；逐项导入审查、确认版本和可恢复移除思路参考 EMMM2。这些流程由 APMM 按自身数据和事务重新实现，没有复制三个项目的源码或资产，也没有引入它们的依赖。d3dxSkinManage-Plus 的非商业与额外署名许可、EMMM2 本地许可材料未明确的情况均不能当作 GPL 源码引入授权。具体上游、路径、采用范围与核对边界见 `../REFERENCE-PROJECTS.md`。
