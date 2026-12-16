# 源码导航

本页维护稳定的职责入口。人工任务报告归档在已忽略的 `reports/`。机器生成的构建报告、验收日志和源码摘要保留在工作盘，由 `APMM_REPORT_DIR` 等现有配置指定。

根目录只保留 README、AGENTS、CHANGELOG 等入口文档、项目许可和构建约定文件。长期指南集中于 `docs/`，归属正文位于 `docs/legal/`。运行 `pnpm check:layout` 可检查根目录验收文件、历史产物目录和内嵌插件源码是否重新出现；固定运行库仅由 `vendor/runtime/` 维护。

| 目录                  | 职责                                            |
| --------------------- | ----------------------------------------------- |
| `src-ui/`             | React 界面、主题、交互和查询快照                |
| `src-tauri/`          | Rust 后端、Tauri 配置和独立更新助手             |
| `src-tauri/wix/`      | MSI 安装路径选择与候选目录验证             |
| `config/`             | 资源目录、完整名称、分类、下载来源和公钥        |
| `../APMM-plugin-example-notes/` | 第三方插件清单与侧栏、设置页接入示例 |
| `public/`             | 随界面构建的静态资源，例如 `logo.svg`          |
| `src-ui/assets/`、`src-tauri/icons/` | 界面所用资源与原生程序图标 |
| `../APMM-plugin-asset-tool/` | 可选的本地游戏资产提取工具                      |
| `../APMM-plugin-ui-preview/` | 可选 UI 预览插件的查看器与生命周期测试          |
| `../APMM-asset-tools/` | 面向 AI 的统一资产维护 CLI、独有布局与配置代码；复用资产插件基础解析 |
| `../APMM-asset-tools/library/` | 开发维护统一目录与可复用成果批次；详见 [资产库](../../APMM-asset-tools/docs/LIBRARY.md)，不属于应用运行数据 |
| `../APMM-asset-tools/archive/` | 原路径不变的历史索引、快照和上游工具，只读登记到统一目录 |
| `workshop-service/`   | 本地投稿审核和静态目录生成，HTTP 服务为可选能力 |
| `tools/`              | 类型生成、构建、打包和隔离验收入口              |
| `vendor/`             | 固定的第三方源码、运行库及许可                  |
| `docs/`               | 使用、迁移、架构、发行说明和界面截图            |
| `skill/`              | 工作流 Markdown 索引、项目 skill 维护源与操作补充；同步安装到 Codex |
| `reports/`            | 被 Git 忽略的编号任务报告，不上传源码仓库       |

技术栈、状态所有权和运行时资源位置见[架构与不变量](ARCHITECTURE.md)。上游链接、本地参考副本及采用范围见[参考项目](REFERENCE-PROJECTS.md)。

## 界面

`app/SidebarNavigation.tsx` 组织固定导航、装扮快捷项和插件入口。`modules/cosmetics/` 维护装扮大类、投放提示与浮层，`useCosmeticShortcutDrag` 处理内部长按手势，独立于原生文件拖入。`core/domain/cosmeticBoards.ts` 保存展示分区和快捷偏好规则；资源页的 `stateKey` 隔离各板块状态。完整约定见[资源分类与装扮](RESOURCE-CATALOG.md)。

`src-ui/app/App.tsx` 编排导航和页面生命周期；`modules/` 放置页面与直接子组件；`hooks/` 处理查询和订阅；`core/services/` 封装 IPC；`core/domain/` 保存纯业务规则；`core/ipc/generated/` 由 Rust 生成。

总览入口为 `OverviewPage.tsx`；资源页面由 `ResourcePage.tsx` 编排，`ResourceList.tsx` 保留实体归属，角色支持皮肤优先与部位优先，怪物保持实体、部位层级，规则位于 `core/domain/resources.ts`；`ResourceCandidateRow.tsx` 在原图左侧独立展示资产与 outimg 定位按钮，原版与候选之间用竖线区分，`ResourceGroupCard.tsx` 提供完整实体的分组入口，`core/domain/resourcePresentation.ts` 统一六档尺寸、标准默认值、紧凑排列和旧布局偏好迁移，`ResourceSizeControls.tsx` 共用尺寸面板和统一开关；工坊位于 `WorkshopPage.tsx` 与 `modules/workshop/`；作者模式位于 `AuthorPage.tsx` 与 `modules/author/`。关于与作者开关在设置中。

搜索规则位于 `core/domain/resourceSearch.ts`，资源对象的规范化身份、别名与名称词元使用弱引用预处理；`resourceSearchCache.ts` 只缓存当前资源数组版本内的下标和评分，同时限制条目数与结果总量。`resources.ts` 保留筛选与完整实体分组，`ResourcePage.tsx` 通过共享筛选入口读取，资源快照或增量更新产生新数组时自然失效。定向测试为 `test/frontend/core/domain/resourceSearch.test.ts`，规模基准为 `test/benchmarks/resource-search.mjs`；运行说明见[测试入口](../test/README.md)。

`src-tauri/src/thumbnails.rs` 在同一路径与缓存的请求开始读取源文件前合并等待；开始计算摘要即关闭批次，后到请求重新完整校验。阻塞生成任务持有配额至实际结束，缓存仍为独立的 384 像素 PNG，不改原图或资源载荷。取消、批次替换与源内容变化回归位于 `test/rust/thumbnails/tests.rs`。

软件更新由 `UpdateSettings.tsx` 展示检查、安装入口和进度，`hooks/useStartup.ts` 管理默认开启的定时检查与持续提醒，`core/services/softwareUpdate.ts` 串联后台下载终态、收据版本复核与既有安装命令。`modules/PreviewDownloadPrompt.tsx` 读取本地缓存状态并提供缺少预览图时的启动提示，开关由工作区设置持久化。`test/acceptance/verify-preview-prompt-ui.mjs` 使用隔离浏览器资料验收下载提醒与 outimg 定位，不执行真实下载。`test/acceptance/verify-six-comments-ui.mjs` 验收六项界面批注，不执行真实安装。

`UiPreviewPage.tsx` 处理预览和来源选择，安装后通过侧栏进入，也保留 `DebugPage.tsx` 的调试入口。`UiPreviewFrame.tsx` 维护隔离消息桥，`uiPreviewHost.ts` 准备单页只读快照，`core/domain/uiPreview.ts` 校验入口、消息与素材地址。查看器运行代码位于 `../APMM-plugin-ui-preview/viewer/`，随独立插件分发。使用与数据位置见 [游戏界面预览](UI-PREVIEW.md)。

`PluginMarketPage.tsx` 和 `modules/plugin-market/` 展示插件目录、安装状态和管理操作。受信 ZIP 安装由 `core/services/pluginMarket.ts` 进入全局队列。`core/domain/extensionSurfaces.ts` 整理已安装插件的入口，清单协议见 [插件页面接口](PLUGIN-EXTENSIONS.md)。`shared/SegmentedTabs.tsx` 统一设置、投稿和市场的分类标签。`ThemedSelect.tsx` 统一主程序选择框。`vendor/wry` 固定版本补丁落实 Windows 初始化脚本的主框架限制，其源码纳入便携构建输入摘要。

任务小窗 `TaskPopover.tsx` 与完整页 `TaskPage.tsx` 共用 `TaskPanel.tsx` 的快照、取消、重试和结果诊断；`LegacyMigrationNotice.tsx` 把只读发现的旧库候选作为可跳转提醒放入任务面板，不额外维护一份任务状态。

`shared/PreviewBackgroundPicker.tsx` 与 `shared/preview-surface.css` 为放大、对比和资产工作台提供磨砂相框、棋盘、浅色及深色背景。只改变展示表面，不改写 PNG，也不创建额外全尺寸背景图片。

`shared/SearchInput.tsx` 与 `shared/search-input.css` 为工坊、预设、资产对象、UI 预览及依赖查找提供统一的放大镜输入外观，保留各模块原有筛选状态。

## 后端

resource_index/ 维护公共目录快照、签名包校验、原子指针和只读关联查询；用户 Library 保持原职责。ResourceIndexSettings.tsx、useResourceIndex.ts 提供独立检查和提醒。完整契约见 [独立资源索引](RESOURCE-INDEX.md)。

既有 auxiliary.rs 与 asset_workbench/mod.rs 继续负责插件进程编排和工作台入口，只接入只读快照及结果修订校验；索引安装与查询由独立模块维护。packages.rs、preview_engine.rs、PackageDialog.tsx、SessionImportDialog.tsx 和 SettingsPage.tsx 本轮只接入分析修订、可选预览或独立设置组件，保持原有事务和页面职责。

`startup_recovery.rs` 与 `startup_recovery/` 负责启动格式闸门、进程恢复状态、只读来源预检和专用命令；`app.rs` 统一连接恢复顺序、IPC 与图片协议的闸门。`StartupRecoveryGate.tsx` 位于正常 Provider 之前。`storage_usage.rs` 和 `storage_usage_scan.rs` 只读统计固定所有权类别，设置页展示 `StorageUsagePanel.tsx` 与 `TrashPanel.tsx`。

`import_sessions/` 保存逐项身份、分析/接受版本和结果；`packages/session_sources.rs` 核对原包与分卷身份、摘要和即时密码，`package_session.rs` 保管无凭据的会话载荷。前端 `SessionImportDialog.tsx` 编排流程，`ImportSessionPasswordPrompt.tsx` 单独处理逐包即时认证。`candidate_trash/` 持有恢复与收尾凭据，启动先于 Vault 扫描接入。

预设创建任务由 `task_dispatch.rs` 转发至 `presets.rs` 的后台观察与保存流程；`preset_domain.rs` 复用已校验观察，`preset_capture_tests.rs` 覆盖同槽候选、实际冲突及取消。`tasks.rs` 在同一任务锁内处理取消和进入提交，避免取消已接受后仍写入。

浏览器模拟由 `core/ipc/mock.ts` 路由，`mockAuthor.ts`、`mockPackages.ts`、`mockImportSessions.ts`、`mockPlugins.ts`、`mockApx.ts` 和 `mockWorkshop.ts` 分别维护领域状态，`mockTasks.ts` 提供可取消的串行队列。`mockPreviewSamples.ts` 在空库时提供明确标注的内存图片，`previewDialogs.ts` 提供当前库图片、示例包与插件选择；模拟不写入用户文件。`test/acceptance/verify-browser-comments-ui.mjs` 和 `verify-browser-comments-empty-ui.mjs` 验证可批注流程及浏览器图像解码，`verify-browser-comments-native.mjs`、`verify-browser-comments-scale.mjs`、`verify-browser-comments-apx-native.mjs` 与独立夹具模块验证 B 盘发行副本的真实协议、真实库测量和 APX 收据。

`config/catalog-evidence/` 保存脱敏来源表、具名纹理目录和证据状态；`tools/id-name-catalog/` 提供只读预演、明确写入和回归。`resource_rules.rs` 以目录身份为先，提取映射只补未知槽位。前端 `core/domain/resourceMatching.ts` 与 `dropImport.ts` 共用分级唯一匹配，只有后端未识别的 PNG 才接入。

旧库完整复制由 `migration.rs` 编排；非空库候选补齐由 `migration_merge.rs` 处理，逐槽位保留同名多候选和当前应用；两者共用 `migration_journal.rs` 的提交与恢复。`migration_candidate_tests.rs` 验证候选保留、取消、失败恢复，以及真实旧库在隔离目录中的迁移与重新扫描。

更新分钟间隔的读取兼容位于 `storage.rs`，保存入口为 `settings_commands.rs`，展示契约为 `dto.rs`；`update_interval_tests.rs` 验证默认值、旧小时转换及范围。前端 `core/domain/updateSchedule.ts` 计算剩余等待时间，`hooks/useStartup.ts` 管理定时器取消及失败节流，`modules/UpdateSettings.tsx` 提供分钟输入。已有 `storage.rs` 超过 500 行，设置兼容测试放在独立文件；后续变更按相关职责渐进拆分。

拖入由 `hooks/useResourceDrop.ts` 管理事件、命中与异步反馈，`core/domain/dropImport.ts` 处理纯分流规则，未知 PNG 由 `modules/DropImportDialog.tsx` 选择归属。后端 `image_drop.rs` 提供只读名称匹配和首个候选应用，`image_import.rs` 保留校验与入库提交；普通文件选择器不启用拖入策略。

| 模块                                                                    | 职责                                  |
| ----------------------------------------------------------------------- | ------------------------------------- |
| `app.rs`、`lib.rs`、`dto.rs`                                            | 应用生命周期、命令注册和生成契约      |
| `storage.rs`、`workspace.rs`、`workspace_cache.rs`                      | 权威资源库、展示快照和可重建缓存      |
| `directory_observation.rs`、`directory_scan.rs`、`file_verification.rs` | 锁外文件观察、提交复核和 PNG 校验缓存 |
| `directory_watch.rs`、`directory_monitor.rs`                            | 路径通知、事件合并、监听取消与回退    |
| `vault_sync.rs`、`directory_sync.rs`                                    | Vault 与游戏目录各自的同步语义        |
| `originals.rs`、`original_cache.rs`、`thumbnails.rs`                    | 原图来源、后台校验和独立缩略图        |
| `resource_transaction.rs`、`migration*.rs`                              | 资源事务、备份回滚与旧库迁移          |
| `packages.rs`、`presets.rs`、`apx.rs`                                   | 包、预设和 APX 的独立兼容行为         |
| `author/`、`workshop/`                                                  | 离线草稿投稿、签名目录、预检与安装    |
| `preview_engine.rs`、`preview_install.rs`                               | 预览清单、来源选择、安全解包与安装    |
| `ui_preview_plugin/`、`ui_scene.rs`                                    | UI 插件签名安装、静态协议和场景目录   |
| `extensions/`                                                          | 第三方插件清单验证、安装与设置持久化 |
| `mod_preview.rs`、`mod_preview_*.rs`                                   | 只读来源、精确槽位、派生图和快照导出  |
| `updates.rs`、`update_channel.rs`、`portable_update.rs`                 | 更新选择、收据、白名单和恢复          |

已有较大的 `packages.rs`、`resource_mutation.rs`、`preview_engine.rs` 保留历史协议边界；修改时只接入所需适配入口。新的文件校验、目录观察和工坊流程各自独立，避免继续扩充兼容模块。逐文件行数可运行 `tools/source-inventory.py` 输出到本地报告目录。

`app/App.tsx` 是现有超过 500 行的应用编排入口，负责页面引用与导航回调。`app/PackageMenu.tsx` 管理包菜单的键盘和指针操作。插件管理与预览行为分别位于独立页面和领域模块。`vendor/wry` 中超过阈值的文件是保持上游结构的第三方源码，Windows 局部补丁及其测试独立记录于 `APMM-PATCH.md`。

局部预设的逐级部位选择位于 `modules/PresetSlotAdder.tsx`。`modules/PresetsPage.tsx` 维护同一预设的草稿、已保存预览和提交状态，`modules/PresetConfirmationDialog.tsx` 展示固定分析修订的确认结果；持久化和详情查询分别由管理服务与 hook 负责。`modules/PackageDialog.tsx` 的导出步骤共享勾选项和任务结果，导入审查由 `modules/SessionImportDialog.tsx` 单独维护。`test/acceptance/verify-drop-native.mjs` 超过 500 行，按用户操作顺序在同一隔离发行进程复验拖放、重复候选、文件选择和空白处导入，避免分段重建资源库改变测量条件。

导入审查的各阶段通过 `modules/ImportSessionStep.tsx` 排列正文、提示与常驻操作区。应用弹窗焦点及关闭行为由 `shared/Ui.tsx` 管理，独立大图和双图的窗口布局在 `interface.css`，图片缩放与平移在 `shared/PanZoomImage.tsx`。

资产工作台的 AssetToolWorkbench.ts 当前为 506 行，负责同一 React hook 的查询、选择、预览修订与全局任务衔接；混合范围的纯规划已独立到 core/services/assetScopePlan.ts。保留 hook 的共享状态和 effect 生命周期，避免仅为行数增加交叉状态包装。对应 AssetToolWorkbenchScope.test.tsx 为 535 行，集中覆盖该 hook 的冷启动、范围组合和兼容边界；按行为分组，不混入生产实现。此处记录超过 500 行评审阈值的职责结论，后续新增独立职责应另建模块。

APX 目录的物理身份、去重与 app.info 安全解析集中在 `src-tauri/src/apx_directories/matching.rs`；`apx_directories.rs` 保留渠道配置、候选与唯一修复编排。前端 `core/domain/apxDirectories.ts` 规划同一安装的 root/Data 联动，`modules/ApxDirectories.tsx` 提交确认结果。

`modules/ApxPage.tsx` 超过 500 行，仍围绕同一 APX 页面编排渠道检查、安装、还原和导出；Steam 国服正式版与测试版的纯版本比较位于 `core/domain/apx.ts`，总览提醒位于 `modules/OverviewVersions.tsx`。页面继续复用现有任务与查询状态，不新增独立安装状态。

`src-tauri/src/apx/cache_jobs.rs` 独立负责安装/还原/完整缓存载荷范围及后台让位流程。已有超过 500 行的 `apx.rs` 只接入范围和共享目录解析；`tasks.rs` 的新增代码仍围绕统一任务状态、去重及通道所有权，未在其中堆入 APX 下载业务。后台缓存以现有 TaskSnapshot 的 `apx-prefetch` kind 表达，前端任务展示和查询失效复用现有入口。

手动相似查重位于 `src-tauri/src/candidate_similarity/`：`scan.rs` 串行读取并计算指纹，`fingerprint.rs` 保存差异哈希、颜色及透明度筛选，`store.rs` 管理有界派生缓存与最近扫描，`groups.rs` 提供阈值分组、分页与保护投影，`clean.rs` 在既有候选回收事务前重新核验引用和内容。`tasks.rs` 的独立只读扫描通道不成为资源写入上下文，清理继续使用原写入通道。

前端 `modules/candidate-similarity/` 共用现有任务、对比及回收入口。`CandidateSimilarityDialog.tsx` 编排扫描、取消、分页和确认，`SimilarityReview.tsx` 展示候选与保护原因，`review.ts` 校验选择及逐项结果。`directory_monitor/committed.rs` 保留可信内部提交链与已知槽位的局部同步；观察阶段的计数由 `directory_observation.rs` 和 `directory_scan.rs` 输出，未知变化仍走原保守路径。

发行回读由 `test/acceptance/verify-cnb-publication.py` 按阶段或全部计划验证，阶段只输出 `STAGE_OK`，全部才输出 `ALL_OK`；显式 `--report` 保存失败和续做依据。`verify-update-app.mjs` 的公开发现模式使用真实旧二进制执行正常检查、下载与安装，和预填收据的安装链验收分开记录。
