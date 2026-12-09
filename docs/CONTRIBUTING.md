# 参与开发

欢迎提交问题、改进文档或贡献代码。APMM Next 使用 Rust、Tauri 2、React 和 TypeScript，目前的桌面发行及原生验收目标为 Windows x64。开始前请阅读 [AGENTS.md](../AGENTS.md)、[架构说明](ARCHITECTURE.md) 和[源码导航](FILE-MAP.md)。

## 获取源码与准备环境

从 GitHub 或 CNB 克隆本仓库，进入包含 package.json、VERSION 和 src-tauri/ 的目录。下文所有命令均在该目录执行。源码可以放在任意有足够空间的位置，不要求与维护者使用相同的盘符或目录名。

Windows 开发需要：

- Node.js 22，以及 package.json 中 packageManager 指定版本的 pnpm。
- Rust stable 的 MSVC 工具链（stable-x86_64-pc-windows-msvc）。
- Visual Studio 2022 Build Tools 的「使用 C++ 的桌面开发」工作负载和 Windows SDK。
- Microsoft Edge WebView2 Runtime。
- PowerShell 7.2+，用于仓库中的 PowerShell 工具。

Python 3.12+ 仅用于部分构建和验收工具。主程序运行、前端开发均不依赖 Python；独立资产插件的 Python 环境由插件自己的锁文件管理。

## 换机开发环境

先选择**源码目录之外**、空间充足的工作目录。下面的 D:/APMM-work 只是示例，请按自己的磁盘修改。测试、前端缓存和构建报告均使用这个目录；不要把真实游戏目录或已有用户数据当作测试目录。

```powershell
$env:APMM_WORK_DIR = 'D:/APMM-work'
$env:APMM_REPORT_DIR = Join-Path $env:APMM_WORK_DIR 'reports'
$env:TEMP = Join-Path $env:APMM_WORK_DIR 'temp'
$env:TMP = $env:TEMP
$env:APMM_VITE_CACHE_DIR = Join-Path $env:APMM_WORK_DIR 'vite-cache'
$env:npm_config_cache = Join-Path $env:APMM_WORK_DIR 'npm-cache'
New-Item -ItemType Directory -Force $env:TEMP, $env:APMM_REPORT_DIR | Out-Null
pnpm.cmd install --frozen-lockfile --store-dir "$env:APMM_WORK_DIR/pnpm-store"
pnpm.cmd dev
```

浏览器预览默认位于 http://127.0.0.1:1420。它使用开发传输和模拟命令，适合验证页面交互，不能证明原生 IPC、文件选择器或游戏写入正确。端口冲突时使用 pnpm.cmd dev --port <空闲端口>。

先按 `Ctrl+C` 结束前面的 `pnpm dev`；`tauri:dev` 会自行启动 Vite，避免重复占用端口。随后在同一终端配置本机工具链并运行桌面应用：

```powershell
# rustup 安装的 MSVC stable 工具链；没有使用 rustup 时，填 cargo.exe 所在目录。
$env:APMM_RUST_BIN = Split-Path (rustup which --toolchain stable-x86_64-pc-windows-msvc cargo)
# 使用 Visual Studio Installer 自带的 vswhere 查找本机 C++ Build Tools。
$vswhere = Join-Path ([Environment]::GetFolderPath('ProgramFilesX86')) 'Microsoft Visual Studio/Installer/vswhere.exe'
$vsPath = & $vswhere -latest -products '*' -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath
if (-not $vsPath) { throw '请先安装 Visual Studio C++ Build Tools。' }
$env:APMM_VSDEV = Join-Path $vsPath 'Common7/Tools/VsDevCmd.bat'
$env:CARGO_TARGET_DIR = Join-Path (Get-Location) 'src-tauri/target-msvc'
pnpm.cmd tauri:dev
```

若工具装在自定义位置，直接设置 APMM_RUST_BIN 和 APMM_VSDEV；它们分别是 Rust 可执行文件目录和 VsDevCmd.bat 的完整路径。tools/cargo.mjs 会检查这两个位置并设置 MSVC 环境。复用已有 Cargo target，不为每项测试建立一份依赖缓存。Rust 工具链和 registry 的存放位置由自己的 rustup/Cargo 配置决定。

上述环境变量仅用于开发、构建和隔离验收。正式版使用操作系统提供的临时目录，持久数据按安装类型保存，用户无需设置开发变量或准备特定盘符。

## 检查命令

先按上文配置工作目录，只运行与改动有关的测试。宿主测试集中于 test/，分层和更多入口见 [test/README.md](../test/README.md)。

| 目标              | 命令                                                                                                                              |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| 目录结构          | `pnpm.cmd check:layout`                                                                                                           |
| TypeScript        | `pnpm.cmd typecheck`                                                                                                              |
| 前端定向测试      | `node node_modules/vitest/vitest.mjs run --config test/vitest.config.ts <测试文件>`                                               |
| Rust 静态检查     | `pnpm.cmd rust:check`                                                                                                             |
| Rust 定向测试     | `node tools/cargo.mjs test --lib --no-default-features --features tauri/test --locked --offline <模块过滤词> -- --test-threads=1` |
| Rust 格式         | `node tools/cargo.mjs fmt -- --check`                                                                                             |
| IPC 命令同步      | `node tools/sync-ipc.mjs`                                                                                                         |
| Rust DTO 类型导出 | `node tools/cargo.mjs test export_bindings`                                                                                       |
| 源码信息脱敏检查  | `node tools/audit-source.mjs`                                                                                                     |

--offline 要求已经取得锁文件中的依赖，首次准备依赖时可以去掉该选项。前端不加文件过滤时，pnpm.cmd test 会运行全部前端用例。

验证脚本默认值不代表本机一定有对应的游戏、插件或固定夹具。原生验收前按[测试入口](../test/README.md)设置自己的 APMM_BUILD_REPORT、APMM_BACKGROUND_LAUNCHER、APMM_TEST_PYTHON 及具体夹具变量。只在新的隔离副本中测试，保留失败现场，不向玩家的真实游戏或资源库写入。

开发预览可用 APMM_PREVIEW_DATA_DIR 指向已有 library.json 与 vault/ 的只读资料，APMM_PREVIEW_ROOT 指定原图；未提供时依次尝试 ASTRAL_DEV_DATA_DIR、APMM_WORK_DIR/dev-data。APX 原生验收使用 APMM_APX_FIXTURE_DATA_DIR 中的 cache/apx/ 与 plugins/，默认夹具位置为工作目录下的 fixtures/apx/data/。

每轮构建、测试前后检查实际输出位置、目录占用和磁盘余量。保留共用缓存、用户数据及可复现证据，清理前核对具体范围。

## 构建与版本

VERSION 是版本真源。独立应用功能或修复交付递增 PATCH，并同步 package.json、src-tauri/Cargo.toml、src-tauri/Cargo.lock 的主程序条目、src-tauri/tauri.conf.json 和 CHANGELOG.md。同一轮连续修改或重试沿用目标版本；纯文档、skill 和维护工具整理不升版。

构建便携包需要 Python，并使用新的产物目录，避免覆盖已有证据：

```powershell
$buildId = [guid]::NewGuid().ToString('N')
$env:APMM_DIST_DIR = Join-Path $env:APMM_WORK_DIR "releases/$buildId"
$env:APMM_REPORT_DIR = Join-Path $env:APMM_WORK_DIR "reports/$buildId"
$env:APMM_BUILD_REPORT = Join-Path $env:APMM_REPORT_DIR 'portable-build.json'
pnpm.cmd build:portable
```

构建会校验版本、生成 IPC、编译前端和 Rust、收集白名单文件并生成 ZIP 与摘要报告。前端嵌入正式程序，构建期间输入变化会停止交付。APMM_BUILD_PYTHON 可指定构建 Python，未设置时使用 PATH 中的 python。构建不会自动发布或覆盖已有安装。MSI、兼容包、签名、渠道和更新清单见[发行规范](RELEASING.md)。发布版本应同时提供对应源码及构建说明。

## 代码与 PR

- 前端遵循「页面 → hooks → 服务 → IPC 传输」；纯业务规则放在 core/domain/。后端命令入口负责适配，事务、下载、提取与更新由各领域模块维护。新增跨 IPC DTO 使用 ts-rs。
- 默认采用完整解决问题的最小改动，复用同类实现，不顺带重构无关模块或调整玩家文案。新增非平凡注释使用简体中文，解释契约、生命周期及重要副作用。
- 手写文件新增或明显扩展至超过 500 行时，检查是否混合独立职责；保持同一职责的理由登记在 [FILE-MAP.md](FILE-MAP.md)，不为行数机械拆分。
- 测试、专用夹具与验收脚本放在 test/，生产工具放在 tools/。Rust 测试通过 cfg/path 子模块访问私有实现，不为测试扩大生产可见性。
- PR 说明触发条件、行为变化、验证结果与未验证环境，区分自动化测试、编译、实际包、原生交互及游戏实机证据。

本项目源码使用 **AGPL-3.0-only**，完整正文见 [LICENSE.txt](../LICENSE.txt)。保留上游版权、许可头和第三方归属；不能因宿主许可变更而替换第三方许可。实际引入代码或资产时核对来源、许可和采用范围，更新[参考项目表](REFERENCE-PROJECTS.md)与[归属说明](legal/NOTICE.md)。

提交前检查 git diff 与待提交文件，运行源码信息脱敏检查。依赖安装目录、构建输出、临时报告、密钥、令牌和用户数据不应入库；既有 .gitignore 不会自动取消已经跟踪的文件。远端推送或发布前应取得维护者对目标与范围的确认。

## 独立插件维护边界

普通宿主开发不需要克隆所有插件。插件是独立项目；开发相关集成时，才将相应源码放到宿主仓库的同级目录：

| 项目                    | 职责与入口                                                                    |
| ----------------------- | ----------------------------------------------------------------------------- |
| APMM-plugin-asset-tool/ | 资产提取插件；按其 README 安装锁定依赖、运行测试和 node tools/build.mjs。     |
| APMM-plugin-ui-preview/ | 独立 UI 查看器；按其 README 构建，宿主接入见 [UI-PREVIEW.md](UI-PREVIEW.md)。 |
| APMM-asset-tools/       | AI 资产维护 CLI；使用前阅读该项目 README 与 docs/LIBRARY.md。                 |

宿主只维护协议、安装、IPC 和集成验收。资产分类的维护源为宿主 config/sections.json，通过资产插件的 python tools/sync-definitions.py 同步，不手改生成副本。第三方或 vendor 保持自己的测试与许可边界。

AI 资产维护先查统一 library/ 的来源与状态，只生成缺失或过期成果；校验后归入维护项目的资产库。历史 archive/ 只读登记，不改写原路径、摘要或证据。构建、缓存、临时测试和签名材料不入库；该库不是用户应用或插件的运行依赖，也不是应用数据中的 library.json。维护者本机的具体工作盘与操作规范见 [skill 工作流](../skill/apmm-next-modding/references/workflows.md)。

工坊默认采用离线导出、人工收稿；普通用户投稿无需部署 HTTP 服务。开发审核、目录签名或可选服务时，阅读 [workshop-service/README.md](../workshop-service/README.md)，其 Python 依赖和第三方声明分别管理。

## Linux 开发边界

Linux 可以开发前端及部分 Python 工具，目前未提供 Linux 桌面发行包。Tauri 原生构建另需 GTK 3、WebKitGTK 4.1、OpenSSL 和 AppIndicator 等平台依赖；前端运行成功不能视为 Linux 桌面适配完成。

```bash
export APMM_WORK_DIR="$HOME/apmm-work" # 可以改到其他空间充足的磁盘。
export TMPDIR="$APMM_WORK_DIR/temp"
mkdir -p "$TMPDIR"
pnpm install --frozen-lockfile --store-dir "$APMM_WORK_DIR/pnpm-store"
pnpm dev
```

Windows 文件拖放、凭据、游戏路径检测和更新助手需要单独的平台验证。

## Codex 预览

仅在用户明确要求预览或批注时打开 Codex 内置浏览器。先核对 Vite 的端口、所属进程、准确回环 URL、目标页面与数据加载；通过 `APMM_UI_URL` 将同一地址传给验收脚本。将浏览器资料放在本轮工作目录，保留服务供批注，结束时只关闭本任务启动的实例。详细流程见 [workflows.md](../skill/apmm-next-modding/references/workflows.md)。

## 工作流文档与 skill 同步

skill/ 保存本项目的工作流 Markdown，索引见 [skill/INDEX.md](../skill/INDEX.md)。维护者及 AI 会话使用项目维护版 skill/apmm-next-modding/，Codex 用户级同名目录只作安装副本。普通贡献者无需安装 Codex 或复制维护者的本机环境。

修改 skill 后，从仓库根执行以下命令，同步来源并校验 SHA-256；额外文件只报告，不自动删除：

```powershell
pwsh -File tools/sync-apmm-skill.ps1
pwsh -File tools/sync-apmm-skill.ps1 -Check
```

项目与安装副本有差异时先核对实际内容，不盲目采用较新的文件时间。敏感操作的授权只来自当前对话明确覆盖的范围，旧报告和 skill 不授予远端写入权限。Codex 浏览器预览、本地验收安装及空间检查的具体流程见 [workflows.md](../skill/apmm-next-modding/references/workflows.md)。

## 本地产物与公开文档

长期指南维护在 docs/，公开文档使用相对路径、可配置变量和明确标注的示例，不依赖维护者的用户名、盘符、已有安装或凭据。机器构建报告、源码摘要、日志和截图放在源码外的工作目录；APMM_REPORT_DIR 指定机器报告目录。源码清单可由 tools/source-inventory.py 生成。

## 任务报告

维护者与 AI 的独立任务使用被 Git 忽略的 reports/<递增编号>/YYYYMMDD-HHmmss-任务简称.md。编号为全局四位起递增值，独占创建空目录，冲突时重取；日期与阶段时间采用 UTC+08:00。同一任务续做追加原报告，普通贡献者无需提交本地报告。

报告记录目标、状态、关键取舍、受影响文件与职责、实际命令及结果、产物位置、未验证范围和接续入口。大日志与机器 JSON 放在源码外，报告仅引用可脱敏证据。交付分别报告自测、实际安装与用户验收；用户尚未操作时记录「用户验收待确认」。
