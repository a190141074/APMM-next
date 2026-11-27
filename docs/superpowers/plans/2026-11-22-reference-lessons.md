# 参考项目借鉴实施计划

> Agent 执行入口：使用 subagent-driven-development 和 test-driven-development，按下列任务落实并审查。

**Goal:** 在现有 APMM 数据与部署语义上落实报告 0011 的优先项，补齐诊断、存储可见性、可继续导入、恢复与删除，并为条件候选建立真实验证。

**Architecture:** Library 仍是资源与设置的唯一权威。新记录仅保存操作意图、审查会话、恢复材料或派生诊断；不引入 SQLite、同进程执行插件、全局提权或后台自动清理。UI 经现有 service/IPC 读取，修改和恢复沿既有任务通道/库锁。

**Tech Stack:** 当前 Rust/Tauri 2、React 18/TypeScript、TanStack Query、Vitest；无新依赖。

**Spec:** 本地报告 `reports/0011/20261121-014659-三个参考项目深度研究.md`；用户已授权“执行计划”，并授权先提交现有工作。

**2026-11-27 结项范围：** 下列勾选对应本轮 `0.4.19` 的精确源码快照、发行包与 AI 隔离验收；证据归档在报告 0011。L9 标签条件不触发，未新增全局图片预算。并行工作随后将共享工作树推进到 `0.4.20`，该后续版本不在本计划本轮已通过的构建和原生证据范围内。用户验收待确认；本轮按用户最新要求暂不提交，历史授权不延用。

## 全局约束和基线

- 基线提交 a6710452d4ebe5a5f5f9499510aa6512fac9a74f，0.4.15；实施分支 codex/reference-lessons。
- 既有 164 项文件备份在 B:/APMM-next-work/reference-lessons-20261122/baseline-before，未推送远端。
- 沿用当前 checkout 和已有依赖、target-msvc；不创建默认落 C 盘或重复依赖的工作树。独立智能体按文件所有权并行，不碰其他任务负责文件。
- 大产物、日志、临时文件放 B 盘；每轮测试/构建后测磁盘与实际输出，不做未经授权的删除。
- 不复制参考项目代码/资产，不引入它们的依赖；实际采用行为须更新 REFERENCE-PROJECTS、关于页和必要 NOTICE。
- 新代码中文说明，超过 500 行按职责拆分。继承大文件仅做相关窄改动。
- 当前授权覆盖本地源码与隔离验证；覆盖安装、真实游戏部署、备份恢复、破坏性清理、推送/发行另行确认。

## 执行任务与验收

### T1 / L1：统一前端诊断与局部错误边界

- 文件：core/domain/diagnostics.ts 与测试；core/services/diagnostics.ts；app/FrontendErrorBoundary.tsx；main.tsx；必要 Rust 日志入口。
- 接口：`safeDiagnostic(value: unknown): string`、`redactDiagnosticText(text: string): string`、`reportFrontendError(context: string, value: unknown, detail?: string): void`、`installGlobalErrorHandlers(target: Window): () => void`。
- 先测敏感字段/URL/多层 JSON、循环/getter、超大文本、报告失败无递归，再实施；边界提供诊断位置、重试/退出，不能取消后端任务。
- [x] 测试先红后绿；TypeScript 与集成挂载检查。

### T2 / L2：存储只读总览

- 文件：storage_usage.rs 与测试；StorageUsagePanel.tsx、独立service与类型；SettingsPage 小入口。
- 接口：`storage_usage() -> Result<StorageUsage, String>`、`storage_location_reveal(category: String)`；类别由后端固定映射，前端不传路径。
- 展示 Vault、索引、资产原图、预览、缩略图、插件、更新恢复、导入/迁移暂存、日志、WebView，明确所有权、逻辑字节、数量、错误、可重建与受保护。只读，不提供清理动作。
- 测 junction/符号链接、目录消失、读错、受保护类别；扫描 spawn_blocking，不持 Library 长锁；同一目录不重复计算。
- [x] Rust/前端定向测试、类型生成及设置入口。

### T3 / L5：普通资源事务跨重启恢复

- 文件：resource_transaction.rs、专用 resource_journal 模块与测试；app.rs/启动保护由主智能体集成。
- 保留 `apply_batch(modimg, items, commit)` 兼容入口。计划持久前后摘要、库提交前后证据、受管暂存/备份；发布前后均有耐久状态；恢复默认回滚未提交批次，已提交只收尾。
- 不能凭目标指针报告整批成功；外部修改、丢备份、坏 journal 保留证据并阻止覆盖。恢复需核对根/文件身份、无链接路径与来源范围。
- 故障矩阵：暂存、首文件、第N文件、库提交前后，子进程硬退出；恢复幂等、残留诊断、源改动、外部文件改动。
- [x] 行为测试先红后绿；独立硬退出夹具；启动接入。

### T4 / L3-L4：可继续的导入审查会话

- 文件：import_sessions 模块、packages 队列窄适配、image_import/任务调度窄适配；importSession service；PackageDialog 分离阶段/结果组件。
- 稳定 session/item ID，保存不含密码的来源身份、分析版本、人工接受版本、选择与归属、阶段和逐项结果；阶段至少 review/committing/completed/interrupted。
- 密码仅内存；重启恢复需重新提供密码并验证源/暂存摘要。持久会话不等于任务历史；已提交条目不能重复导入，临时载荷仅本会话拥有。
- 先完成“创建→审查→关窗继续→提交”最薄完整链，再补重启/部分失败/取消。默认精确规则优先，未知要求人工归属。
- 风险顺序与筛选由纯函数确定；重复跳过、失败、已入库但应用失败分别表达。确认绑定分析版本，重分析默认使旧人工接受失效。
- [x] 生命周期/CAS/确认过期/双提交/无密码落盘/跨重启测试，前后端与原生IPC。

### T5 / L6-L7：可恢复候选移除与明确重试边界

- 文件：candidate_trash 模块；resource_mutation::remove_file窄转发；维护面板/独立回收组件与service。
- 应用内恢复记录保存候选完整元数据、原槽位、原相对路径、内容摘要和共享引用；仅最后引用移除时隔离载荷，保留成功/待清理状态。
- 禁止把隔离目录纳入 Vault 扫描。库/游戏提交失败恢复；恢复只能到空闲位置或相同字节，冲突不覆盖。真实恢复由用户明确点击确认。
- 文件占用显示路径、原因与可重试条件；固定原根/身份重试，不自动杀进程。清理凭据损坏或路径被替换即保留证据。
- [x] 共享路径、当前应用、失败回滚、重启、原路径重占、取消/占用等测试与入口验证。

### T6 / L8-L12：条件候选与故障验收

- 插件/图片：先测迟到回调、nonce切换、清缓存代次和取消等待；配额跟随阻塞任务真实生命周期。实测后才决定新缓存预算，不任意提高并发。
- 元数据三方编辑：CandidateInfo 保存时带 base；逐字段合并非冲突修改，冲突默认拒绝；UI保留草稿、展示冲突及明确选边。PNG与槽位身份不自动合并。
- 恢复/版本：拒绝未来格式写入，损坏原文保留；恢复预检索引、引用、摘要、目标与空间，安全点与源受保护；最小恢复UI不依赖正常业务加载。
- 标签 L9 是原报告明确的产品需求条件项：不自动新建标签体系，将需求状态和未采用原因保留为条件；不把它算作已实施。
- L12 固定夹具测首次可交互/阶段停顿/IPC与峰值，记录真实样本与边界；无性能优化收益宣称。
- [x] 对照每项列完成/条件不触发/未完成，不能以测试窄绿替代完整目标。

### T7：集成、审查与交付

- 主智能体统一修改 lib.rs/IPC生成、App/Settings集成；其他智能体不并发改这几处。
- 每任务做行为与工程审查；最终全分支审查；只跑相关定向测试和必要类型/编译/原生隔离验证。
- 交付版本默认 0.4.16，同轮连续修改沿用；更新所有版本真源、CHANGELOG、架构与采用来源。
- B盘打包、核实源码输入和ZIP，完成前准备具体安装目标及备份，再请用户批准覆盖；不把旧安装授权借给本轮。
- [x] 源码脱敏、定向测试、TypeScript、Rust编译、隔离真实IPC、打包审计、磁盘检查、编号报告。

## 接续账本

进度、证据与决策写入 reports/0011 原报告的新阶段，并在 B:/APMM-next-work/reference-lessons-20261122/progress.md 保持逐任务状态。目标持续到必要项实际完成并验证；不得将首批功能完成写成全部计划完成。
