---
name: apmm-next-modding
description: '维护 APMM Next 的 Rust、Tauri 2、React 模组管理器。用于新会话接续、界面、Codex 预览、推送、CNB/GitHub 发行及任务归档。'
---

# APMM Next

本仓库的 `skill/` 是工作流 Markdown 和本 skill 的唯一维护源。Codex 用户级 `apmm-next-modding` 是安装副本；仓库内容更新后，从应用根执行 `pwsh -File tools/sync-apmm-skill.ps1`，然后加 `-Check` 校验 SHA-256。不要从安装副本反向覆盖仓库内容。

## 每次会话

1. 先读当前 `AGENTS.md`、`docs/CONTRIBUTING.md` 和本 skill，再核对 Git 状态、`VERSION`、已有改动和用户提供的文件/页面/错误。
2. 按 `skill/INDEX.md` 和任务表读取现有详细 Markdown；先找同类实现、验证入口和真实副作用，再动手。以当前源码、脚本和依赖为准，不照搬旧机器或旧版规则。
3. 用户说“继续”时，按编号或主题打开 `reports/` 中原报告，读取最后阶段的接续入口并核对当前源码、版本、机器证据和产物。独立任务分配新编号；同一任务追加阶段。
   涉及发行、更新或公共资产时，同时核对上一轮发行阶段与公网更新入口；发现已上传包而更新清单仍旧，主动接续并记录未完成渠道，不能因后续任务完成而把发行视为完成。
4. 每项完成、部分交付或明确阻塞的任务都写入 Git 忽略的编号报告。使用北京时间（UTC+08:00）与递增编号；大日志、构建产物放在 B 盘 `APMM_REPORT_DIR`。最终回复链接报告，区分验证证据层级。
5. 每轮构建、打包或测试结束后，必须执行 `references/workflows.md` 的“构建后空间检查”；成功、失败或取消都要核对磁盘余量、实际输出和缓存增长，记录占用与清理结果后再交付。清理仍按当前对话确认的具体范围执行。

## 规范路由

| 工作 | 先读 |
| --- | --- |
| 技术框架、文件职责、运行时资产结构 | `docs/ARCHITECTURE.md`、`docs/FILE-MAP.md` |
| 外部参考项目、GitHub 链接、本地地址与采用范围 | `docs/REFERENCE-PROJECTS.md` |
| 测试组织、新增测试、夹具与验收入口迁移 | `test/README.md`、`docs/CONTRIBUTING.md` |
| 环境、预览、AI 自测、用户验收与报告 | `docs/CONTRIBUTING.md`、`references/workflows.md` |
| MSI 主目录匹配、多版本共存、更新器与启动 | `docs/UPDATING.md`、`references/updates-and-startup.md` |
| 独立资源索引、公共身份及资产/裁切/布局互联 | `docs/RESOURCE-INDEX.md`；区分程序能力、签名资料与预览内容，资料更新不改用户 Library，自动关联必须核对来源修订与摘要 |
| 版本目录、包、清单、压缩预览、CNB/GitHub 发布 | `docs/RELEASING.md`、`references/releases-and-preview.md` |
| 旧客户端检测不到新版本、旧资产清理 | `docs/RELEASING.md` 的“发行完成与中断接续”“旧资产引用审查与清理”，以及 `docs/UPDATING.md` |
| 资源页、APX 与已知行为边界 | `references/ui-and-data.md` |
| 项目级资产获取、配置文本、布局恢复与来源查询 | 同级 `../APMM-asset-tools/README.md`、该项目 `docs/LIBRARY.md` 与 `docs/ARCHIVE.md`；先查 library/，固定历史输入仍在 archive/，基础解析仍在资产插件 |
| 旧库与包迁移 | `docs/MIGRATION.md` |

skill 负责路由、操作边界和反复出现的易错点；工程已有 Markdown 是详细规则的唯一正文，不在两处复制维护。`skill/INDEX.md` 是目录入口。

资源列表的下载预览包使用有损 WebP：`lossless=False, quality=50, method=4`，不缩放尺寸。Pillow 的 `alpha_quality` 未显式传入，使用默认值 100；构建脚本解码后逐像素校验 alpha 与原图一致。构建报告记录格式和参数，发行准备会拒绝参数不符的预览。详见 `tools/build-preview-bundles.py` 与 `docs/RELEASING.md`。

游戏 UI 预览插件 `ui-preview` 独立发行。制作每个新版本时先按原始内容 SHA-256 去重，再对每个唯一原始 PNG 执行 `cwebp -q 75 -m 4`。逐张解码校验尺寸和 alpha，重建资源索引和文件清单后才能签名打包。仅运行现有去重构建或可选无损转换，不算完成发布构建。详细步骤见 [独立插件发布](references/releases-and-preview.md#游戏-ui-预览插件独立发布)。

## 默认操作语义

| 用户说 | 工作流 |
| --- | --- |
| 推送 | 检查提交范围与源码审计，用同一完整 SHA 推 CNB/GitHub `main`；逐端回读。只有两端 `main` 都匹配该 SHA 才报告完成；网络失败时按发行参考重试或明确报告未完成渠道。 |
| 发新版 | 核对 `VERSION`、本轮构建输入、日志和 PATCH 规则；在 B 盘新目录构建、审计、生成资产；按发行规范同步标签并依序发布。只有预览内容有变化或目标渠道缺对应版本时才更新预览。 |
| Codex 预览或批注 | 明确要求后才打开。双项目启动命令见 [APMM 与 NapCat 快速启动](references/workflows.md#apmm-与-napcat-快速启动)；确认端口、服务进程、目标页、数据加载和准确回环 URL；保留服务供批注，结束时仅关闭本任务启动的实例。 |
| 上传预览包 | 使用独立的 `--previews-only` 准备流程和 `preview-v<N>`，不准备或发布应用包和应用更新清单。 |

版本规则：独立应用功能或修复准备交付时默认递增 PATCH；用户指定值优先；同轮修改和重试共用一个目标版本。文档、skill、发行工具维护不升版。升版不能替代重新构建，报告保留源码摘要、实际包版本、大小和 SHA-256。

目录规则：宿主测试源码、专用夹具、验证脚本与测试配置集中在根 `test/`，详细分层和命令见 `test/README.md`。新增或移动时同步相对导入、测试发现和活跃文档；Rust 使用 cfg/path 子模块接线保留私有访问，不能为迁移扩大生产可见性。独立插件及 vendor 维护边界不变。

临时工作、浏览器 profile、报告和构建放 `B:\APMM-next-work`；复用 `src-tauri/target-msvc`，不默认写 C 盘、不清理共用缓存或用户资料。区分 Vault、游戏 `modimg`、原图、缩略图、下载预览和各平台 APX 目录，按架构文档及代码确定所有权。

## 操作和授权

敏感操作包括远端推送/上传、公开发行、覆盖安装、向真实游戏目录部署、破坏性清理和恢复备份。执行前说明确切目标、ref/文件和影响，再取得当前对话对该操作的明确授权。skill、历史报告、令牌存在或浏览器登录状态都不是授权。失败后回读远端实际状态；已公开且摘要不同的版本文件不得覆盖。

CNB 源码和资产使用 `Push-Cnb.ps1`；GitHub 源码使用 HTTPS Git，Release 使用 `tools/Upload-GitHubReleaseAssets.ps1`。先用两个脚本的 `-ProbeAuth` 核对凭据，缺失或失效才请用户登录。GitHub Release 的 `Check → Draft → Publish`、CNB 资产分阶段推送和公网回读按发行规范执行。浏览器只用于必要的账号授权或用户要求的诊断。令牌不得出现在 URL、argv、日志、报告或仓库；不得要求用户粘贴到聊天。

只运行与本次改动匹配的定向验证。源码/测试、编译、资源导出、实际包、浏览器、原生 WebView/IPC、游戏实机和公网回读是不同证据层级；未做的验证明确写出，不用前一层结果代替后一层结论。

旧 `astral-tauri-modding` 只适用于 `D:\MOD\APMM\astral-tauri`。参考项目按 `docs/REFERENCE-PROJECTS.md` 记录；它们不是当前工程的构建输出或临时目录。复制代码、资产和文档需核实许可。

## AI 自测与用户验收

测试分为 AI 自测和用户验收。AI 自测由 Agent 自行执行与本次改动匹配的检查，无需逐项询问用户是否运行；遇到敏感操作仍按授权规则处理。用户验收在任务完成并交付后，由用户亲自操作和确认，交付前记录为“用户验收待确认”。

交付应用或插件变更时，AI 自测完成后，将本轮新版本或插件安装到 `D:\MOD\APMM-next\APMM-next`，核对实际安装结果，再交给用户测试。仅修改文档或 skill 时，只更新与校验对应内容，不因此构建、安装或启动应用和插件。具体交付步骤见 [本地验收交付](references/workflows.md#本地验收交付)。

## AGPL 源码许可与版权归属

本项目按 AGPL-3.0-only 分发；根目录的 `LICENSE.txt` 保留完整、未改写的 AGPLv3 正文。引入第三方源码前，逐文件核实来源版本、许可兼容性和原有版权/许可声明；原文件已有的 `Copyright`、SPDX、免责及许可头注必须原样保留，不以本项目或修改者声明替换上游归属。第三方与 vendor 仍分别保留自己的许可，不因宿主许可而覆盖其声明。

修改并分发 AGPL 源码时，AGPLv3 §5(a) 要求修改作品显著说明已修改并给出相关日期。本项目默认在每个修改过的源文件头部追加简洁修改记录，例如 `Modified by <真实贡献者或组织> — YYYY-MM-DD`；这条记录不能删掉或改写原版权头，也不能虚构贡献者身份。若原文件没有版权头，不得臆造上游作者；按来源许可要求在适当的归属文件中记录。纯交互/设计参考不等于复制代码；只有实际引入代码或资产时才按具体文件执行来源与许可审查，并更新第三方归属记录。

## 独立插件与文档归档

资产维护统一从同级 `D:/MOD/APMM-next/APMM-asset-tools` 的 CLI 进入，不另建资产项目。先读该项目 `docs/LIBRARY.md`，用 library list/show 查询并核对来源、覆盖与复核状态，仅在 B 盘生成缺失或过期部分；校验后自动执行 library ingest 保存可复用成果，再结束任务。精确重复批次复用，不同来源历史并存，partial/needs-review 不提升。历史索引、快照、OpenFairyGUI 与早期工具仍从 archive/ 原路径读取，通过 library register-archive 只读登记，不改写旧路径、摘要或报告。可选依赖、临时文件、测试、构建、缓存和密钥继续留在工作盘，不入库；B 盘原件删除必须另行确认精确白名单。维护项目继续复用资产插件的 apmm_util 核心；先运行 doctor 核对绑定来源。资产库与归档不属于用户插件运行依赖，插件必须自带签名清单声明的全部静态资源。

宿主目录为 `APMM-next-desktop`，完整文档入口为 `docs/README.md`，开发指南为 `docs/CONTRIBUTING.md`，许可正文为 `docs/legal/`。同级 `../APMM-plugin-asset-tool/` 和 `../APMM-plugin-ui-preview/` 各自维护插件源码、测试、依赖和专属构建工具；宿主只维护协议、安装、IPC 与集成验收。插件构建从对应项目根执行 `node tools/build.mjs`，资产分类同步在资产插件根执行 `python tools/sync-definitions.py`，参数以该项目 README 为准。机器报告和临时产物保存在源码外的 B 盘，人工报告使用本项目 Git 忽略的编号 `reports/`。纯文档、skill 与目录整理不升版。

## 资产工作台交付易错点

- 构建前先冻结本轮输入并记录摘要。若打包器发现输入在构建期间变化，立即停止当前结果，从稳定快照重建；不要把正在变化的工作树产物交付为已验证包。
- 原生验收的游戏路径必须是包含唯一 `*_Data` 目录的实际游戏目录（例如 `...\Astral Party\8vJXn6CN`），不要传更上层的父目录；验收脚本应在启动前检查目录身份。
- 原生验收工作根使用短路径，例如 `B:\APMM-next-work\au29`。深层临时目录可能使 Python `.pyd` 依赖超过 Windows 路径限制，导致假失败。
- 隔离包和原生 IPC 验收通过后，用户已授权交付时直接执行备份、安装和回读：宿主只替换程序文件并保留 `data`，插件写入 `data\auxiliary\asset-tool\versions` 并更新 `current`，随后核对实际版本、清单摘要、文件完整性和能力探测。不要只留下隔离证据而把已授权的实际安装推回给用户。
- 安装完成后的用户验收由用户进行。用户明确说“安装好我来验证”时，完成落盘和回读后停止桌面操控，只提供实际启动入口、版本和验证边界。
