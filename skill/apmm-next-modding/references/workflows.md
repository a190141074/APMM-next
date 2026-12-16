# 开发、验证与交付入口

所有命令以 `D:\MOD\APMM-next\APMM-next-desktop` 为工作目录。先读当前 docs/CONTRIBUTING.md 和对应脚本，以下是定位用的本机配置，不是跨机器路径保证。

## 环境与启动

Windows 使用 Node.js 22、package.json 指定的 pnpm、Rust stable MSVC、Visual Studio C++ Build Tools、Windows SDK、WebView2。资产插件构建使用 Python，主程序运行不要求系统安装 Python。

```powershell
$env:APMM_WORK_DIR = 'B:\APMM-next-work'
$env:TEMP = 'B:\APMM-next-work\temp'
$env:TMP = $env:TEMP
$env:APMM_RUST_BIN = 'B:\Rust\rustup\toolchains\stable-x86_64-pc-windows-msvc\bin'
$env:APMM_VSDEV = 'B:\VS\BuildTools\Common7\Tools\VsDevCmd.bat'
pnpm.cmd install --frozen-lockfile
pnpm.cmd dev
```

预览通常在 `http://127.0.0.1:1420/`。原生开发用 `pnpm.cmd tauri:dev`，它经 `tools/cargo.mjs` 调用 Tauri CLI 并关闭默认 custom-protocol；正式构建启用该 feature。不要用正式 bundle 配置冒充开发预览。

Linux 准备和 GTK/WebKitGTK 依赖按 docs/CONTRIBUTING.md；目前已有记录不包含 Linux 桌面编译/运行证据。可准备环境，但支持状态必须由新证据确认。

## 定向检查

| 改动 | 当前入口 |
|---|---|
| 前端类型 | `pnpm.cmd typecheck` |
| 前端纯规则 | `pnpm.cmd exec vitest run <测试文件> -t <相关用例>` |
| UI 与目录操作 | 启动 Vite 后 `node test/acceptance/verify-about-apx-ui.mjs` |
| 紧凑资源页与任务浮窗 | `node test/acceptance/verify-compact-ui.mjs` |
| 卡面列表与布局切换 | `node test/acceptance/verify-resource-list-ui.mjs` |
| 总览版本卡与入场动画 | `node test/acceptance/verify-overview-ui.mjs` |
| 工坊卡片与双视图 | `node test/acceptance/verify-workshop-cards-ui.mjs` |
| 其他资源交互 | `node test/acceptance/verify-ui.mjs` |
| Rust 静态检查 | `node tools/cargo.mjs check`（脚本当前检查 all-targets） |
| 平台目录迁移与隔离 | `node tools/cargo.mjs test --lib apx_directories` |
| 其他 Rust 领域 | `node tools/cargo.mjs test --lib <相关过滤词>` |
| IPC 常量 | `node tools/sync-ipc.mjs` |
| DTO 类型 | `node tools/cargo.mjs test export_bindings`，可缩小至相关生成用例 |
| 格式 | Prettier 检查改动前端文件；Rust 用 `node tools/cargo.mjs fmt -- --check`，继承的无关格式差异不引发全仓重写 |
| 第三方许可 | `node tools/third-party-notices.mjs` |
| 原生 IPC | 检查隔离路径和夹具后，构建副本运行 `node test/acceptance/verify-native.mjs` |
| 原生 APX 状态与缓存 | 同上，`node test/acceptance/verify-apx-runtime.mjs` |
| 更新助手 | 同上，`node test/acceptance/verify-updater.mjs` |
| 启动与增量扫描 | 按 `updates-and-startup.md` 核对夹具和启动器后，`node test/acceptance/verify-incremental-native.mjs` |
| 压缩预览的真实安装 | `node tools/cargo.mjs test --lib preview_release_artifacts`，包路径按测试读取的环境变量配置 |
| 正式包预览显示 | 构建报告与独立桌面配置后，`node test/acceptance/verify-preview-native.mjs` |

只验证本次改动及必要调用链；不要默认重跑全套无关测试。报告过滤掉的测试数量，既有警告和新失败分开说明。

PowerShell 下 `pnpm.cmd` 经 cmd 转发时可能改变带 `|` 的正则参数。Vitest 多用例过滤可直接用 `node node_modules/vitest/vitest.mjs run <文件> --testNamePattern '用例甲|用例乙'`。

资产源码测试先进入同级 `../APMM-plugin-asset-tool/`，使用现有 `.venv/Scripts/python.exe -X utf8 -B -m unittest ...` 和 `PYTHONPATH=src`；优先相关模块。分类生成在该项目根执行 `python tools/sync-definitions.py`。不要为了普通 UI 任务重新打包整个资产运行时。

AI 资产维护先按 `../APMM-asset-tools/docs/LIBRARY.md` 查询 library list/show，核对来源、状态与完整性后复用。只在 B 盘补算缺失或过期部分，校验后自动入库可复用成果，再结束任务；archive/ 只读登记，partial/needs-review 不自动提升。临时、测试、构建、缓存和签名材料不入库。空间检查分别记录 B 盘生成量与 D 盘入库量，入库成功不授权删除原件，仍需单独确认准确清理白名单。

## 浏览器证据的范围

`tools/local-preview.ts` 可以读取受限的本地元数据和真实图片；测试可以在传输边界注入平台目录和任务夹具。真实图片解码和 DOM 操作不代表浏览器已经执行原生游戏写入。

夹具只放在验收脚本或开发边界，不把假目录、假任务或假安装状态加入正式后端以让截图好看。浏览器 profile 与 screenshots 在 B 盘隔离目录；文件选择器、正式 WebView、系统外链和外部拖放需要原生证据。

收到明确的 Codex 预览或批注要求时，先核对端口占用者、启动参数和返回页面，再复用正确实例。找不到对应实例就从应用根以隐藏进程启动 Vite，将日志重定向到 B 盘任务目录。端口被占用时用 `pnpm.cmd dev --port <空闲端口>`，并给验收传同一 `APMM_UI_URL`。用内置浏览器打开回环地址，查看可见页面、目标页面和数据加载状态。确认后保留页面与服务。HTTP 成功或面板排队只可报告这一步。浏览器证据范围见上文。

### APMM 与 NapCat 快速启动

两项目已安装依赖时直接启动 Vite，不先执行 `pnpm install`。启动前只查询 1420 端口监听者及其命令行：复用属于目标仓库的进程；若已由 APMM 占用，NapCat 使用 1421。APMM 默认地址为 `http://127.0.0.1:1420/`，NapCat 可用 `http://127.0.0.1:1421/`。

```powershell
# APMM：D:\MOD\APMM-next\APMM-next-desktop
pnpm.cmd dev

# NapCat：D:\MOD\APMM-next\NapCatQQ-Desktop-main
pnpm.cmd run dev -- --host 127.0.0.1 --port 1421
```

若 NapCat 的 pnpm 启动因 `ERR_PNPM_IGNORED_BUILDS` 退出，直接用仓库现有 Vite，不重新安装依赖：`node node_modules/vite/bin/vite.js --config src-ui/vite.config.ts --host 127.0.0.1 --port 1421`。APMM 换端口时先运行 `node tools/check-layout.mjs`，再从应用根运行 `node node_modules/vite/bin/vite.js --host 127.0.0.1 --port <空闲端口>`。新实例的 stdout/stderr 写入 `B:\APMM-next-work\<本轮任务>\`，并以隐藏进程启动。

启动后核对端口 PID 的可执行路径和命令行，并请求根页面；APMM 还应确认 `/__workspace` 返回工作区数据，NapCat 根页面使用演示数据。将核实后的回环 URL 在 Codex 内置浏览器打开并保留页面和服务供批注。桌面专属交互在浏览器预览中使用隔离的前端模拟状态，并明确标注为预览操作；模拟调用不得进入桌面 IPC、改写用户文件或伪称已完成真实安装。原生行为仍须单独做桌面验收。

先确认预览数据入口存在 `library.json` 和 `vault/`。本机 `B:\APMM-next-work\dev-data` 若只有 Vault，可在启动 APMM 前设置 `APMM_PREVIEW_DATA_DIR='D:\MOD\APMM-next\APMM-next\data'`，只读已安装应用的资源库；不得为了预览改写该数据目录。新机器按真实安装或隔离夹具位置选择入口，根页面成功不能代替 `/__workspace` 成功。

预设、作者草稿、包导入导出、插件安装更新、APX 和工坊均可在浏览器中模拟。模拟文件选择器提供当前库图片、示例资源包、插件 ZIP 与清单；新版导入可保存审查、关闭后从设置恢复。缺少本地库或没有可读候选时，页面明确提示使用两张内存示例图片，不为预览创建真实库。刷新页面后清空模拟业务状态。

定向验收使用 `node test/acceptance/verify-browser-comments-ui.mjs`，空库图片解码与作者树使用 `node test/acceptance/verify-browser-comments-empty-ui.mjs`。验收时固定源码，禁用测试页 HMR，调用页面实际加载的服务模块 URL，避免带时间戳模块与无时间戳模块产生两份模拟状态。发行副本的真实任务与作者/包协议使用 `verify-browser-comments-native.mjs`，真实大库测量使用 `verify-browser-comments-scale.mjs`，APX 安装还原与收据使用 `verify-browser-comments-apx-native.mjs`；入口均位于 `test/acceptance/`，需要本轮构建报告和独立桌面启动器。浏览器示例不作为原生安装证据。

原生验收默认使用独立 Windows desktop；运行前读对应脚本，显式设置它要求的 `APMM_BACKGROUND_LAUNCHER`、`APMM_TEST_PYTHON` 与隔离目录。缺少配置不回退为可见测试窗口。只有用户明确要求展示的应用/预览才保持可见。

`TEMP/TMP` 指向 B 盘只约束继承它们的进程，不代表 Codex 内置浏览器缓存、聊天日志或 Windows 分页文件也已迁走。用户报告 C 盘突然吃满时，先只读核对余量、近期创建/修改的大文件、进程内存、pagefile 当前/峰值和 Codex 错误日志；不能把内存耗尽产生的系统占用归因于源码文件，也不能未经授权删除缓存或改变分页设置。

## 构建后空间检查

每轮构建、打包或测试都必须完成空间检查，失败或取消也不能跳过。执行前记录实际输出位置、目录占用和相关磁盘可用字节；结束后再次测量目录占用与磁盘余量，将本轮增长、清理结果或保留原因写入任务报告。大日志和空间明细放在 B 盘任务目录，不在 C 盘新建缓存或重复 Cargo target。

- Cargo 按本轮实际 `CARGO_TARGET_DIR` 检查，默认复用 `src-tauri/target-msvc`。分别核对 `debug/incremental`、`debug/deps`、`debug/build`、`release` 和安装器暂存；必要时按大文件、扩展名和修改时间追查增长。一次性验收可按调试需求评估使用单次环境变量 `CARGO_INCREMENTAL=0`，不默认修改全局工具链或项目调试配置。
- 前端、插件和打包流程检查实际输出、本任务临时目录及浏览器资料，不只看最终 ZIP 大小。递归统计和删除前先检查重解析点，跳过 junction 或符号链接目标，避免把其他盘的内容计为本目录占用。`msi-resources-*` 是安装器指向 B 盘暂存的 junction；检查本轮遗留时只处理已确认的链接本身，不能递归删除目标。
- `incremental` 是可重建的增量缓存；`deps`、`build` 与 `.fingerprint` 共同服务于后续编译，体积大不代表全部过期。PDB 用于调试和崩溃定位，按本轮需求判断是否保留。需要清空缓存时按完整缓存范围处理，不零散删除 `.pdb` 或 `.rlib` 后留下不完整编译状态。
- 清理前列出准确绝对路径、预计释放量和下次重建代价，确认 Git 归属及活动构建、调试、验收进程，按当前对话的具体授权执行。删除前验证解析后的目标处于已批准范围，删除后核对目标状态并重新测量目录占用和磁盘余量。文件长度合计与磁盘实际释放量分开报告。

保留源码、锁文件、必要资源、第三方源码及许可、固定运行库、用户数据、共用依赖缓存和仍需复现的报告或发行产物。不得用整个源码根、B 盘工作根或 `git clean -xfd` 代替清理清单。没有本轮空间检查记录，不将该轮构建或测试作为已完成交付。

## 构建、发行与继续任务

读 [releases-and-preview.md](releases-and-preview.md) 和工程 `docs/RELEASING.md`：覆盖当前构建报告路径、版本目录、源码输入摘要、MSI 打包副作用、预览编码与新旧清单发布顺序。软件更新的身份、退出交接与恢复边界读 [updates-and-startup.md](updates-and-startup.md)。

- `VERSION` 是版本真源，同步 package.json、Cargo 主程序版本、tauri.conf.json 和 CHANGELOG 当前章节。界面正式版本来自 `CARGO_PKG_VERSION`，浏览器来自已同步的 package.json；不全局替换依赖或旧兼容版本。
- 普通前端编译可直接输出到 B 盘任务目录；完整包使用当前 `build:portable`。ZIP/MSI 名称、内部元数据、清单与启动快照均核对目标版本；`includes(version)` 不能证明本轮升版或包包含当前源码。
- 所有报告入口先读脚本。当前 `verify-release.py` 默认审计本轮主包，只有显式传入 `--plugin-report` 才审计独立插件；需要时核对插件报告与其已构建版本，不为普通 UI 修改默认重打资产运行时，也不用旧应用报告为新包背书。

## 本地验收交付

AI 自测和用户验收分开记录，按以下顺序交付应用或插件变更：

用户只要求安装明确版本，且已有匹配的可安装包时，采用下方“安装现成包的快速路径”，不进入源码变更的构建、测试和发行准备流程。不要为安装运行无关测试；仅检查包版本和文件完整性，并回读安装结果。若匹配包缺失或校验失败，立即报告具体阻塞，不擅自转为构建任务。

1. AI 自行完成与本次改动匹配的定向检查、构建和适用的原生测试，记录实际结果；无需让用户代跑 AI 能执行的自测。敏感操作按现有授权规则处理。
2. 自测通过后，将本轮新版本或插件安装到用户指定的 `D:\MOD\APMM-next\APMM-next`。先核对安装类型和现有版本，按正常安装或更新流程操作，保留用户数据；覆盖旧安装须取得当前对话对具体目标和影响的授权。只改插件且宿主兼容时，仅安装插件。
3. 回读实际安装的版本、摘要和状态，交付准确的启动入口、用户测试步骤与预期结果。报告分别记录 AI 自测结果、安装结果和“用户验收待确认”。
4. 用户在收到完成交付后自行测试和确认。不要在完成任务前把用户测试作为继续工作的前置条件，也不要代替用户宣称验收通过；收到反馈后在原报告追加结果。

### 安装现成包的快速路径

1. 只读检查用户指定目录的安装类型、当前版本和目标程序是否正在运行；定位与目标版本匹配的现成包。找到一个可信候选后停止扩展搜索，不遍历无关发行目录、历史报告或 Git 历史。会覆盖现有程序文件时，先说明目标、当前版本、覆盖范围及 `data` 保留情况。用户在这项具体影响说明后再次要求安装，即视为对该目标的明确授权，不重复询问。
2. 在 B 盘临时目录解包，并核对压缩包校验文件、包内版本、发行清单，以及清单所列文件的大小和摘要。任何一项不匹配都停止安装并报告，不改用其他版本猜测。
3. 仅按包内发行清单更新程序文件；安装前把将被覆盖的现有程序文件备份到 B 盘任务目录。保留 `data` 和不在发行清单中的用户文件，不做整目录删除或清理。
4. 安装后回读版本，并按同一发行清单核对实际文件大小和摘要。用户希望自行测试时，不启动应用、不运行自动化测试；交付准确启动入口，并区分包校验、落盘校验与用户实机验收。
5. 写简短编号报告，记录包路径与摘要、目标与原版本、更新文件数、数据保留、备份位置和未做的运行时验证。报告写入失败时最多用一个简化命令重试并回读确认；仍失败就如实报告未完成，不连续重写报告命令。

### 工具调用失败时的恢复

- 调用前核对工具名、参数、shell 和工作目录。简单读取或单次复制使用单用途命令；避免把多行 PowerShell 嵌入多层 JSON、JavaScript 字符串和 shell 引号。路径读取使用明确的字面路径。
- 工具在创建进程前报错时，先判断命令是否实际执行。工作目录无效时不要原样重试：用一次简单命令确认当前目录，再使用可用默认目录或在 shell 内显式切换目录。语法或转义失败时，缩短命令后再试一次，不重复相同文本。
- 任何写入命令报错后，先回读目标和实际改动，再决定是否重试；不得假设失败就没有副作用，也不得盲目重复覆盖或恢复备份。
- 连续两次工具调用构造失败后停止命令尝试，向用户报告已完成、未完成和当前状态。若用户给出时限，优先完成指定动作及必要回读；到时限即报告结果，不追加无关诊断或长篇过程说明。

纯文档或 skill 维护只校验变更内容；skill 变更还需同步安装副本并执行 `-Check`。上述应用和插件安装流程仅适用于对应产品交付，不因修改交付规则而立即执行。

## 任务报告与接续

格式以当前工作区应用根 `docs/CONTRIBUTING.md#任务报告` 为准。新会话遇到“继续”先在应用根 `reports/` 找用户指定编号或最近匹配主题，必要时对照用户链接的聊天。读最后阶段的阻塞和接续入口，再用当前 Git、版本和产物验证。独立任务使用新编号，续做在原文件追加小节。写入后用 `git check-ignore` 和 `git ls-files -- reports/` 确认隔离。

```markdown
# 0001 · 任务标题

- 开始与最后更新：YYYY-MM-DD HH:mm:ss UTC+08:00
- 目标与状态：进行中 / 部分交付 / 阻塞 / 完成
- 版本、分支与提交：实际值

## YYYY-MM-DD HH:mm:ss UTC+08:00 · 阶段名称

- 本阶段完成、关键取舍、受影响文件及职责
- 实际验证命令、结果及未验证事项
- 实际产物、独立证据路径和分渠道发布状态
- 下一阶段入口或剩余阻塞
```

`APMM_REPORT_DIR` 默认在 B 盘 `reports/<版本>/`，给机器报告和构建证据使用。人工报告链接相应文件。公开 `docs/` 保持长期指南和展示内容。
- 保留用户数据、签名材料和有复现价值的快照。清理前核对固定绝对路径与授权范围，不把整个 B 盘工作根、源码根、旧工程或共用 Cargo 缓存当作可删除暂存。
