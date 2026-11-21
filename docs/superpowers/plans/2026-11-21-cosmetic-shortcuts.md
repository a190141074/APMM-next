# 分类合并与装扮快捷入口实施计划

> **For agentic workers:** 使用 superpowers:subagent-driven-development 分职责实施并评审，不提交或覆盖已有改动。

**Goal:** 将旧版衍生项目的分类和唯一匹配规则适配到主体，并实现装扮大类及可拖动快捷入口。

**Architecture:** config 维持资源定义源，资源页维持真实槽位操作。装扮大类和快捷项是展示偏好，pointer 长按状态机独立于原生文件导入。

**Tech Stack:** React、TypeScript、Rust、Tauri 2、现有 Lucide 和 Radix。

**Spec:** ../specs/2026-11-21-cosmetic-shortcuts-design.md

## Global Constraints

- 来源旧版不能覆盖主体现有功能；用户授权保留 dirty 状态继续。
- 不新增依赖；中文注释；新手写文件按 500 行审查。
- 数据来源为 candidate，未知名称不猜测。
- 稳定资源 key、canonical、应用槽位、候选路径与哈希保持。
- 暂存和构建输出在 B 盘；敏感操作另行确认。

## Task 1: 分类与后端适配

- [x] 对比并备份 config 名称与资源、catalog、workspace_catalog 和 naming。
- [x] 以配置覆盖、跨语言正则、旧候选保留及怪物显示/存储分类写定向回归，确认旧版不满足新增范围。
- [x] 合入新增资源和名称；以 Rust 兼容语法修复 monster_profile；保留主体 config/manifest 路径。
- [x] 扩展 Rust 分类显示和名称消费，按真实部位决定存储分类。
- [x] 按独立资产工具 README 同步分类并适配 -sfw、地块与新增类别；不恢复内嵌插件。
- [x] 执行定向配置、Rust 和插件测试，记录空间与未验证范围。

## Task 2: 唯一智能匹配

- [x] 迁移分级匹配测试，覆盖精确跨区、标准化、身份、别名、拒绝、名称与歧义。
- [x] 保留主体精确文件名规则第一优先级，将未知结果适配到唯一匹配；不得让落点覆盖已知名称。
- [x] 将未匹配和歧义继续交给既有归属步骤，显示真实结果。
- [x] 跑匹配与导入定向回归，审查首候选应用和 APMod 分流。

## Task 3: 装扮板块与拖动组件

- [x] 测大类互斥覆盖、未知项、快捷去重和移动顺序。
- [x] 新增 core/domain/cosmeticBoards.ts，定义稳定大类 key、底层分类/部位映射、资源定位和快捷偏好校验。
- [x] 新增 hooks/useCosmeticShortcuts.ts 与 useCosmeticShortcutDrag.ts，负责持久化和 650ms 长按状态机。
- [x] 新增 modules/cosmetics 中的大类网格、侧栏快捷项、投放提示、拖动浮层和 CSS；复用现有图标与菜单。
- [x] 短按只打开；长按满环才拖；取消与卸载释放所有资源；快捷项右键移除。

## Task 4: 主体导航与资源页接入

- [x] 在 resources.ts 加装扮及新增底层分类标签；storageCategory 使用真实部位规则。
- [x] ResourcePage 增加 stateKey 和 title，贯穿 memory、尺寸、布局及滚动，操作仍使用真实 category。
- [x] App.tsx 将筹码、地块、鼠标等常驻项归入装扮，保留现有扩展插件导航；全局搜索定位对应大类。
- [x] 新增 CosmeticsPage 编排大类网格与既有 ResourcePage；快捷项与大类卡片共享选中板块。
- [x] 检查角色统计、筹码变体、地块/鼠标配对及旧候选管理。

## Task 5: 集成验证与交付

- [x] 新增定向浏览器验收脚本，用隔离 B 盘 profile 操作完整长按、投放、取消、重排、右键移除和持久化链。
- [x] 执行定向测试、typecheck、layout、前端构建及适用 Rust 编译。
- [x] 独立功能先升至 0.4.14；最终采用主体并行同步的 0.4.15，冻结源码并生成一致的交付包。
- [x] 审查相对 before-main 备份的本次差异；保留全部先前改动。
- [x] 完成构建后空间检查，更新 reports/0012。具体安装目标和影响准备完毕后请求覆盖授权。


最终证据：B:/APMM-next-work/tasks/20261121-classification-shortcuts/frozen-input-audit.json、native-browser-frozen/result.json、installed-verification.json。用户已授权本地签名与安装，用户手工验收仍待确认。
