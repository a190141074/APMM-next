# 参考项目

此表记录 APMM Next 实际借鉴、迁入或用于对照的项目。本地路径对应维护工作区的现有副本，其他机器按实际检出位置查找。

| 项目 | GitHub 与其他上游 | 本地参考地址 | 参考范围 | 依据与许可 |
| --- | --- | --- | --- | --- |
| 星趴档案 · AstralParty_Dex | [GitHub](https://github.com/ZtyanCrany/AstralParty_Dex) | 源码 `D:\MOD\APMM-next\AstralParty_Dex-main` | 透明 PNG 预览的半透明磨砂底、白色相框和沿剪影投影；沿用 APMM 原有放大、对比和原图画布，不借用布局、图片或运行时依赖。 | 本地 LICENSE 为 MIT，Copyright (c) 2026 Nemophila & ZtyanCrany。核对 `ui/app.html` 的 `.bust`、`.bustright .print` 与 `.bustleft img`；仅参考视觉与分层思路，APMM 使用 `shared/preview-surface.css` 独立实现，不复制源码或资产。 |
| NapCatQQ-Desktop | [GitHub](https://github.com/NapNeko/NapCatQQ-Desktop) | 源码 `D:\MOD\APMM-next\NapCatQQ-Desktop-main` | 设置分组、紧凑字段布局、APX 状态卡、检查后直接安装的更新流程及页面切换体验。WAAPI 过渡、打断续接和减少动画支持在 APMM 路由及资源列表与详情切换上实现。 | GPL-3.0。见 [NOTICE](legal/NOTICE.md)、[关于页](../src-ui/modules/AboutPage.tsx)、上游 `modules/settings/tabs/AboutTab.tsx` 及[过渡逻辑](../src-ui/hooks/usePageNavigation.ts)。 |
| Crosscore Mod Manager | [GitHub](https://github.com/laoxinH/crosscore-mod-manager) | 来源电脑核查路径 `F:\rust\crosscore-mod-manager-main`；本机接收的交接源码位于 `F:\APMM\apmm-side-version2` | 分类任务结果与真实阶段、候选问题明细中的处理入口、筛选后的选择范围，以及包说明/附图/子包的阅读方式。APMM 使用自身资源库、事务、作者模式和静态工坊协议重新实现。 | GPL-3.0。仅采用交互思路，没有复制 Android 代码或资产；依据见 [作品资料与整合指南](MOD-PUBLICATION.md)及[关于页](../src-ui/modules/AboutPage.tsx)。 |
| FileExplorer | [GitHub](https://github.com/conaticus/FileExplorer) | 来源电脑核查固定提交 `22b69f5a677f23ec96f0578acdcf6ce76a2db60b`，设计与来源记录随交接保留 | 借鉴可搜索字段预整理、名称匹配分层和有界查询缓存思路；APMM 自行实现前端预处理与按资源版本失效的 LRU，保留中文、别名、ID/hash、完整分组和目录监听语义，不迁入全盘索引或上游 unsafe 缓存。 | GPL-3.0。未复制上游代码或资产。对应本仓 `resourceSearch.ts`、`resourceSearchCache.ts` 与 `test/benchmarks/resource-search.mjs`，来源见固定提交 [SearchCore](https://github.com/conaticus/FileExplorer/blob/22b69f5a677f23ec96f0578acdcf6ce76a2db60b/src-tauri/src/search_engine/search_core.rs)。 |
| fd | [GitHub](https://github.com/sharkdp/fd) | 固定提交 `2e8648f10fe55af6258ab90ab889eb8b96033379` 的来源核查记录随交接保留 | 借鉴先做廉价类型/名称过滤、避免重复遍历及保留取消检查的扫描管线思路；APMM 自行实现按路径组件合并通知范围、每根一次筛选及分阶段计时。 | MIT OR Apache-2.0。没有复制代码、资产或引入 fd-find/CLI。对照上游 `src/walk.rs`；本仓实现为 `directory_observation.rs`、`file_verification.rs`，隔离基准见 [测试入口](../test/README.md#目录扫描基准)。 |
| ripgrep | [GitHub](https://github.com/BurntSushi/ripgrep) | 固定提交 `3e85c6c148fdce38a99ceeb9d2780dc7b03b4a4f` 的来源核查记录随交接保留 | 借鉴将遍历、内容校验和结果提交分层测量的思路，保留确定性归并和错误边界；当前不增加全文搜索、忽略规则或并行解码。 | Unlicense OR MIT。没有复制代码、资产或引入 grep/ignore 依赖。对照上游 `crates/core/main.rs` 与 `crates/ignore/src/walk.rs`；本仓 `directory_scan.rs` 记录提交复核及写入耗时。 |
| JASM | [GitHub](https://github.com/Jorixon/JASM) | 源码 `D:\MOD\APMM-next\JASM-main` | 模组管理体验参考。 | GPL-3.0。现有参考记录见 [NOTICE](legal/NOTICE.md)和[关于页](../src-ui/modules/AboutPage.tsx)。 |
| AstralParty.Toys | [GitHub](https://github.com/higashitaniyume/AstralParty.Toys) | 源码 `D:\MOD\APMM-next\AstralParty.Toys-master`<br>发行副本 `D:\MOD\APMM-next\AstralParty.Toys` | 参考 `ReplayLibraryService.ReadMeta` 的内存与磁盘缓存、逐文件复用及失效重解析，用于启动扫描优化；APX 目录匹配参考物理路径规范化与 app.info 公司/产品身份读取，按本项目渠道隔离和确认规则自行实现，未复制上游源码。第三方插件设置参考 `ModManager.ModConfig.cs` 和 `WebUI/js/mods/config.js` 从数据生成宿主表单的做法，页面接口和实现由 APMM 编写。 | AGPL-3.0。见[关于页](../src-ui/modules/AboutPage.tsx)和上游 [ReplayLibraryService.cs](https://github.com/higashitaniyume/AstralParty.Toys/blob/master/src/AstralParty.Toys/Services/Replay/ReplayLibraryService.cs)。 |
| WorkshopUploaderMod | [GitHub](https://github.com/BAKAOLC/STS2-WorkshopUploaderMod) | 源码 `D:\MOD\APMM-next\STS2-WorkshopUploaderMod-main` | 工坊投稿资料、预览图和提交状态参考。APMM 的投稿流程为本地导出、人工收稿审核和静态签名目录发布。 | AGPL-3.0-only。见[关于页](../src-ui/modules/AboutPage.tsx)和[工坊维护说明](../workshop-service/README.md)。 |
| 旧版 Astral Party Mod Manager | [历史 GitHub 发行入口](https://github.com/a190141074/AstralPartyModManager) · [CNB 发行与资源仓](https://cnb.cool/astral-weird-egg/astral-party-mod-manager-assets) | 源码 `D:\MOD\APMM\astral-tauri`<br>历史软件包及更新清单 `D:\MOD\APMM\astral-tauri\release-cnb` | 参考角色紧凑卡、原图定位、缺失预览缓存时的启动提醒及模组输出。迁入历史兼容代码、应用图标与吸猫动画，并保留旧库迁移能力。 | 历史 GitHub 地址来自旧源码 `config/cnb.json`。旧包目录用于对照历史发布结构。迁入内容见 [NOTICE](legal/NOTICE.md)、[关于页](../src-ui/modules/AboutPage.tsx)和[迁移指南](MIGRATION.md)。第三方内容沿用各自许可。 |
| apmm-util / apmm-development | 暂未确认公开 GitHub 仓库 | `../APMM-asset-tools/archive/` 内的固定资料；早期工具位于其 `legacy-apmm-util/` | 早期解析源码冻结；固定原包、索引、报告与 OpenFairyGUI 保留为只读证据，活跃入口不再依赖同级旧目录。维护统一见 `../APMM-asset-tools/`，基础核心为 `../APMM-plugin-asset-tool/`。 | 迁移清单保留逐文件来源摘要；第三方许可按维护项目与插件各自声明查阅。 |
| JiXingModHelper | [GitHub](https://github.com/kldsjfas/JiXingModHelper) | 源码 `D:\MOD\APMM-next\JiXingModHelper-main` | 候选对照。实际采用范围待确认。 | MIT。上游及许可见本地 README、LICENSE。 |

实际采用新项目的设计、行为或实现时，同轮在这里补上主页、本地路径、具体参考点和证据，并更新设置中的[关于页](../src-ui/modules/AboutPage.tsx)。同一项目的源码、发行副本等位置合并记录。浏览过但尚未采用的项目可以标为候选，等到确认采用后再加入关于页。迁入代码或资产前单独核对所用文件的来源和许可，随分发保留要求的版权及许可文本。

## 诊断、导入与恢复流程参考

2026-11-27 按本地研究快照落实以下交互与流程思路；实现沿用 APMM 的 Library、Vault、任务串行通道和既有资源事务，没有迁入参考项目的代码、资产或依赖。

| 项目与上游 | 本地参考地址 | 实际采用范围与本仓入口 | 本地许可核对与边界 |
| --- | --- | --- | --- |
| [cc-switch](https://github.com/farion1231/cc-switch) | `D:\MOD\APMM-next\cc-switch-main` | 统一有界诊断脱敏、按所有权显示存储、持久事务意图、作者资料三方编辑。对应 `diagnostics.ts`、`diagnostic_redaction.rs`、`storage_usage.rs`、`resource_journal/`、`candidate_management/info_merge.rs`。 | 本地 `LICENSE` 为 MIT；只参考思路，原生存储和恢复政策由 APMM 重新实现。 |
| [d3dxSkinManage-Plus](https://github.com/CHN-HelloWorld/d3dxSkinManage-Plus) | `D:\MOD\APMM-next\d3dxSkinManage-Plus-main` | 插件清缓存后迟到回调、阻塞解码持有配额的故障测试，以及分阶段响应、心跳与内存测量方法。对应 `ui_preview_plugin/cache.rs`、`thumbnails.rs` 和 `test/acceptance/reference-metrics*.mjs`。 | 本地 `LICENSE` 是 PolyForm Noncommercial 1.0.0 加 Attribution Integrity Addendum；没有复制源码或资产，不将该许可作为 GPL 宿主的源码来源授权。 |
| [EMMM2](https://github.com/reynalivan/EMMM2) | `D:\MOD\APMM-next\EMMM2-main` | 持久逐项审查、确认绑定分析版本、风险顺序与可恢复候选移除。对应 `import_sessions/`、`SessionImportDialog.tsx`、`candidate_trash/` 和 `TrashPanel.tsx`。 | 本地根目录未找到明确项目许可材料；仅参考行为与交互，没有复制代码、资产或引入依赖。 |

未将条件建议扩张为自动清理、标签系统、全局图片预算或 SQLite 改造。源码/定向测试、发行 WebView 测量、实际安装与游戏行为各自保留独立证据，不以静态对照宣称运行时收益。

插件市场补充参考 NapCatQQ-Desktop 的 `src-ui/modules/components/ComponentsPage.next.tsx`、`ComponentEntityCard.tsx`、`MachineComponentRow.tsx` 与 `componentCardGrid.module.css`：采用分类资源、状态徽章、版本元信息和卡片底部操作的排列关系，正文区域根据宽度变为多列。实现沿用 APMM 现有组件、图标和语义配色，不复制其依赖或运行代码。

插件市场与创意工坊采用一致的卡片阅读顺序：先显示功能分类、作品或插件名称和状态，再展示作者或描述、版本与更新时间，最后放置该领域的主要操作；分类在页面上分组，卡片按可用宽度排列。工坊继续显示封面、作者和标签，插件继续显示安装、更新或卸载状态；共享视觉层级，不合并不同领域的业务操作。

2026-11-26 资源详情动效继续对照 NapCat 源码的 `src-ui/shared/ui/motion/PageTransition.tsx` 与 GPL-3.0 许可：只动画 opacity/transform，快速反向时读取当前帧并取消旧动画回调，隐藏、卸载及减少动画时取消。APMM 使用 `src-ui/hooks/useResourceDetailMotion.ts` 对既有容器实现即时切换和返回焦点，不新增动效依赖。边界与回归见 [Mod 应用与换机整合](MOD-INTERACTION.md)。
