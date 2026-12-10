# 测试与验收

本目录集中保存宿主的测试源码、专用夹具、验收脚本和测试配置。测试只导入真实生产模块；独立插件和 vendor 继续由各自项目维护。

| 目录 | 职责 |
| --- | --- |
| `frontend/` | 镜像 `src-ui/` 的 Vitest 测试 |
| `rust/` | 镜像 `src-tauri/src/` 的 Rust 单元测试，通过 `#[cfg(test)]` 与 `#[path]` 接线 |
| `tools/` | Node、Python、PowerShell 工具回归及固定夹具 |
| `acceptance/` | 浏览器、真实 IPC、更新器和发行包验收 |
| `workshop/` | 工坊服务和作品资料测试 |
| `benchmarks/` | 只读规模与性能基准，按对应功能阶段接入 |
| `vitest.config.ts` | 只发现 `test/frontend/` 测试 |

## 运行约定

在宿主根目录执行。临时文件、日志、缓存、浏览器资料和构建输出放在 B 盘任务目录，不在 `test/` 内生成。当前机器复用 `src-tauri/target-msvc`。

```powershell
$env:APMM_WORK_DIR = 'B:\APMM-next-work\your-task'
$env:APMM_REPORT_DIR = $env:APMM_WORK_DIR + '\reports'
$env:TEMP = $env:APMM_WORK_DIR + '\temp'
$env:TMP = $env:TEMP
$env:APMM_VITE_CACHE_DIR = $env:APMM_WORK_DIR + '\vite-cache'
$env:CARGO_TARGET_DIR = 'D:\MOD\APMM-next\APMM-next-desktop\src-tauri\target-msvc'
New-Item -ItemType Directory -Force $env:TEMP, $env:APMM_REPORT_DIR | Out-Null
pnpm.cmd check:layout
pnpm.cmd typecheck
pnpm.cmd test
```

Rust 测试使用 MSVC 包装器，并按模块定向执行；作品资料测试需要 `--features tauri/test`。Python 工坊测试设置 `PYTHONPATH=workshop-service`，使用项目锁定的 Python 3.12 虚拟环境。

| 验证目标 | 入口 |
| --- | --- |
| 浏览器交互 | `node test/acceptance/verify-ui.mjs` |
| 真实 IPC | `node test/acceptance/verify-native.mjs` |
| 发行包 | `python -X utf8 -B test/acceptance/verify-release.py --build-report <本轮报告>` |
| 工坊测试 | `python -X utf8 -B -m unittest discover -s test/workshop -p "test_*.py"` |
| 工具回归 | `node --test test/tools/**/*.test.mjs` |

搜索、缩略图与目录扫描均使用下述真实生产入口的隔离回归及基准。每轮测试前后记录 B 盘余量、任务目录大小及共享 target 变化。

## 导入、回收与启动恢复定向验证

继续按工作盘约定设置 `APMM_WORK_DIR`、`TEMP/TMP`，并将 `ASTRAL_DEV_DATA_DIR` 指向本轮独立数据夹具；空间扫描另需 `APMM_STORAGE_TEST_ROOT` 指向工作盘子目录。Rust 使用现有 MSVC 包装器及 `--lib --no-default-features --features tauri/test --locked --offline`，按 `import_sessions::`、`packages::session_persistence::`、`candidate_trash::`、`resource_journal::`、`resource_transaction::`、`startup_recovery::`、`storage_usage::`、`diagnostic_redaction::` 和 `candidate_management::info_merge::` 分别过滤。含进程环境的用例使用 `-- --test-threads=1`。新 DTO 用 `export_bindings` 生成，不能用手写 TypeScript 副本代替。

前端定向使用 `node node_modules/vitest/vitest.mjs run --config test/vitest.config.ts <测试文件...>`，避免某些 pnpm 版本将额外 `--` 原样交给 Vitest 后失去文件筛选。仅选择本次涉及的领域、服务和界面测试。

真实发行 WebView 需设置本轮 `APMM_BUILD_REPORT`、已有或经单独验证的 `APMM_BACKGROUND_LAUNCHER`、固定 `APMM_TEST_PYTHON`，所有副本、游戏夹具、WebView profile 和输出必须留在 B 盘新目录。`reference-metrics.mjs` 记录固定冷/暖夹具、观测到的首次交互、后台完成、IPC 字节、心跳与内存；`node --test test/tools/reference-metrics.test.mjs` 先校验统计与实际进程采样。冷/暖样本不表示清空了操作系统文件缓存，也不自动构成优化收益。

以下补验入口应逐个串行执行，不与 `reference-metrics.mjs` 或其他原生测量重叠。共用前置环境为 `APMM_BUILD_REPORT`（当前版本、源码输入与程序清单均校验一致的发行报告）、`APMM_BACKGROUND_LAUNCHER`（已验证的独立 Windows desktop/Job 启动器）、`APMM_TEST_PYTHON`（固定 Python）和位于 B 盘的 `APMM_WORK_DIR`；`TEMP/TMP` 同样指向本轮工作盘。每次运行创建新的 UUID 副本、游戏夹具、WebView profile 与证据目录，禁止复用或搬动已建立身份的数据根。

| 入口（在宿主根执行） | 范围与边界 |
| --- | --- |
| `node test/acceptance/reference-journal-native.mjs` | 真实 storage 测试子进程在库提交前后硬退出，再由发行程序启动恢复与二次启动验证幂等；先完成正常初始化再采集精确库字节基线。不等同于在发行进程内注入全部故障矩阵。 |
| `node test/acceptance/update-recovery-native.mjs` | 在三个隔离发行副本核对旧更新已读回执、未读回执和未结记录，验证任务角标、弹层和完整页面；另通过真实预设任务检查快速失败的反馈。 |
| `node test/acceptance/reference-maintenance-native.mjs` | 真实设置页恢复确认/取消、共享引用、原路径重占与游戏文件占用，以及只读空间统计、日志脱敏和候选资料并发合并；只写本次 B 盘游戏夹具。 |
| `node test/acceptance/reference-trash-recovery-native.mjs` | 真实 `remove_at` 测试子进程在库提交前后中断，发行启动处理真实回收凭据，再经 UI 验证占用、恢复和显式收尾；UI 收尾须先独立观察真实终态与隔离副本消失，随后才验证重复 IPC 幂等。 |
| `node test/acceptance/reference-session-native.mjs` | 空游戏根下的图片成功/包应用失败后续做、实际 `task_cancel` 接受及 `cancelled` 终态、观测真实部分提交后仅终止自有 launcher 并重启续做；`APMM_REFERENCE_SESSION_CASE=partial/cancel/hard-exit` 可单独复现，缺省依次执行。 |
| `node test/acceptance/reference-preview-lifecycle-native.mjs` | 固定24张1024×1024 PNG的真实候选多图解码、12次原图比较关闭、3轮真实协议请求延迟至离页后放行；记录URL账本、DOM、CDP heap及进程树WS/private。只覆盖宿主vault/thumb预览，不替代独立UI插件或启动峰值测量。 |

journal 与 trash 两项另需显式设置 `APMM_RUST_TEST_BINARY`，指向由当前测试源码编译且已核对摘要的 lib test EXE，不使用旧测试产物。它必须包含 `resource_journal::tests::actual_storage_commit_child` 和 `candidate_trash::tests::native_fixture_tests::export_remove_for_release_startup`；验收脚本只运行现成 EXE，不代为编译。运行前核对回收测试导出器允许的 B 盘根与 `APMM_WORK_DIR` 一致，保持最终 app/data、Vault 和游戏目录的路径及身份不变；不能手写或搬移 journal/回收身份凭据代替真实转换。

工具安全边界可先运行 `node --test test/tools/reference-native.test.mjs`，需要同一固定 `APMM_TEST_PYTHON`，其 Windows 文件锁证据不替代发行 app 验收。实际结果以每个 UUID 目录中的 `report.json`、截图及磁盘事实为准，失败保留现场；脚本存在、工具通过或正常审查态重启均不表示提交中恢复已通过。

预览账本与夹具可先运行 `node --test test/tools/reference-preview-lifecycle.test.mjs`，显式提供B盘 `APMM_WORK_DIR`。原生入口只观察真实 `createObjectURL/revokeObjectURL`，不代为清理；未释放URL数量必须回到初始零基线，零字节URL同样拒绝。当前图片链使用协议URL，Blob计数为0不能证明假想Blob缓存已验证。内存取样从页面就绪后开始，探针和采样有开销；不强制GC或清缓存，不以WS是否回落推断泄漏，也不据此预设新预算或优化收益。

## 资源搜索与缩略图

在上述隔离环境执行 `node --expose-gc test/benchmarks/resource-search.mjs`。默认读取 `config/resources.json` 的实际目录，另测明确标注的三倍目录与双候选合成压力；不会扫描或修改玩家资源库。`--out <JSON路径>` 指定报告，`--source <resources.ts路径>` 可对照保存的改前源码；`--compare <基线JSON路径>` 会核对每组全局评分排序和完整角色页结果摘要，不一致时退出失败。基准及其 esbuild 输入摘要随 JSON 保存，输出保持在 B 盘 `APMM_WORK_DIR`。

基准分别记录首次查询、可命中缓存的重复查询、新数组版本查询与页面完整分组。Node CPU 小样本与近似 heap 差不能代替真实 WebView 帧时间、玩家 Mod 库或精确索引内存；不以时间阈值作为测试断言。搜索语义和有界缓存回归为 `pnpm.cmd test -- test/frontend/core/domain/resourceSearch.test.ts`。

缩略图定向回归使用 `node tools/cargo.mjs test --lib --no-default-features --features tauri/test --locked --offline thumbnails::tests -- --test-threads=1`，复用当前 MSVC target。覆盖读源前同源批次、后到请求重哈希、取消/重试与配额释放，保持 384-v1 PNG 和原图不变；不把这些测试视作真实 WebView 或游戏验证。

## 目录扫描基准

按上述隔离环境设置 `APMM_WORK_DIR`、`APMM_REPORT_DIR`，并以 `APMM_BENCH_LABEL` 区分运行轮次。在可用的 Rust 工具链中执行 `cargo test --manifest-path src-tauri/Cargo.toml --lib --features tauri/test directory_observation::scan_benchmarks -- --ignored --nocapture --test-threads=1`；正常测试默认忽略此用例。本机 Windows MSVC 使用 `node tools/cargo.mjs test --lib --no-default-features --features tauri/test --locked --offline directory_observation::scan_benchmarks -- --ignored --nocapture --test-threads=1`，复用现有 target。相关语义回归过滤词为 `directory_observation::tests`、`incremental_tests` 与 `preset_domain::capture_tests`。`tauri/test` 是现有作品资料测试使用 mock_context 所需的测试功能。

`test/rust/directory_scan_benchmarks.rs` 调用真实 `Observation::collect`，在独立夹具中生成 128 个目录、1024 张 2×2 PNG 和 1024 个非图片文件；不读取玩家库。每组预热一次、计时九次，覆盖暖缓存启动、单文件通知、257 个父子重叠通知和带旧观察的强制检查。逐次比较完整相对路径/内容摘要与强制结果，并断言强制/通知路径的哈希读取及解码次数；缓存与夹具克隆、摘要和报告整理不计入收集时间。

报告独占写入 `APMM_REPORT_DIR/directory-scan-<label>-<UUID>.json`，包含全部耗时样本、校验计数和夹具/结果摘要。对照旧实现时，必须保留同一基准、输入摘要、编译配置和校验语义；不能仅关闭校验来制造收益。操作系统文件缓存已预热，2×2 合成图片与 调试构建数据都不能代替正式 MSVC 包、大图片玩家库、WebView 响应或功耗验证；不设脆弱的耗时断言。

移动测试文件时同步相对导入、mock 目标、`import.meta.url`、Python `__file__` 和 PowerShell `$PSScriptRoot`；Rust 保留私有测试接线，不扩大生产可见性。

完整开发与验收流程见 [开发指南](../docs/CONTRIBUTING.md)。

## 独立公共资料验收

Rust 入口为 `resource_index::`，前端入口为资源索引、公共目录、拖入与插件桥定向用例；工具使用 `node --test test/tools/resource-index/*.test.mjs`。签名、版本切换、恢复、任务修订和用户状态保持由自动化测试分别覆盖。格式与边界见 [独立资源索引](../docs/RESOURCE-INDEX.md)。

`real_cache_updates_imports_packages_presets_and_layouts_without_changing_the_program` 默认忽略，运行前显式设置 `APMM_INDEX_REAL_PAIR`（临时公钥及 A/B/专业 B ZIP）、`APMM_INDEX_REAL_CACHE`（只读 PNG 缓存）和工作盘 `APMM_WORK_DIR`，并以 `--include-ignored --test-threads=1` 过滤 `resource_index::`。测试生成新的隔离资源库、加密包与预设预检，核对当前测试程序和原图摘要，不部署真实游戏。这些证据不替代原生 WebView 与最终便携程序验收。

## 图片资产工作台定向验收

工作台原生验收另需 APMM_RUNTIME_TEMP，指向非 B 盘的临时目录。验收副本会故意继承 B 盘 APMM_WORK_DIR，同时将 TEMP/TMP 指向该目录，确认正式构建忽略开发路径并让插件暂存落在宿主解析的系统临时工作根；测试副本、样本和报告仍位于 B 盘。

前端规则、服务和页面的定向入口如下；沿用上文 B 盘 `APMM_WORK_DIR`、`TEMP/TMP` 约定，不启动浏览器或真实插件：

```powershell
node node_modules/vitest/vitest.mjs run --config test/vitest.config.ts test/frontend/core/domain/assetWorkbench.test.ts test/frontend/core/domain/assetWorkbenchNavigation.test.ts test/frontend/core/services/assetWorkbench.test.ts test/frontend/modules/AssetToolWorkbenchScope.test.tsx test/frontend/modules/AssetToolPage.test.tsx test/frontend/modules/AssetToolTaskStrip.test.tsx test/frontend/modules/ResourceCandidateAssetTool.test.tsx
```

覆盖空索引首次选择角色直接加载/提取、不自动 `scan`、静态方向计数不阻止选择、多范围并集、分页移除、旧插件能力守卫、空方向和状态筛选拒绝扩大范围，以及精确单图、导出、已有 UI/未分类清单的兼容路径。保存方案的显式 FGUI IDs 与注册方向组合必须完整传给作用域协议；前端断言只证明请求未丢失，插件实际处理仍需独立验证。

Rust 定向使用 `node tools/cargo.mjs test --lib --no-default-features --features tauri/test --locked --offline asset_workbench:: -- --test-threads=1`。插件源码回归从同级 `APMM-plugin-asset-tool` 根设置 `PYTHONPATH=src`，执行 `.venv/Scripts/python.exe -X utf8 -B -m unittest discover -s tests -t . -p 'test_workbench_scoped*.py'`；测试应证明准备阶段不打开包、只处理所选依赖、保留范围外旧条目，以及已有 FGUI 精确 ID 的混合范围兼容。两类单元测试都不替代真实游戏来源和 IPC 证据。

`verify-asset-workbench-ui.mjs` 使用 `asset-workbench-fixture.html` 中的真实 React 组件，所有模拟命令仅修改当前页内存。设置独立 Vite 回环地址 `APMM_UI_URL`，并将 `APMM_WORK_DIR` 指向工作盘任务目录；脚本不下载浏览器。截图和交互断言不能替代原生提取证据。

`verify-asset-workbench-native.mjs` 验证本轮发行副本与签名插件的真实 IPC。必须显式设置 `APMM_BUILD_REPORT`、`APMM_PLUGIN_BUILD_REPORT`、`APMM_BACKGROUND_LAUNCHER`、`APMM_TEST_PYTHON`、`APMM_ASSET_SAMPLE`（已完成扫描与代表项提取的插件输出）、`APMM_ASSET_GAME` 和 B 盘 `APMM_WORK_DIR`。可用 `APMM_ASSET_LOCALLOW` 指定只读缓存，`APMM_OLD_PLUGIN_ZIP` 指定旧签名包以验证能力兼容。

原生脚本只在新的隔离副本内安装插件、保存方案和导出。样本需包含官方纹理、FGUI 切片及图集、尚未提取的具名纹理；部分失败使用脚本明确标注的隔离来源故障，不要求真实游戏存在不支持项。验证新解码与复用、完整 PNG 摘要和 100% 显示、导出不覆盖、部分失败及精确重试、有界精确提取取消，不启动全量扫描或分类同步。动态方案用隔离索引新增条目模拟更新，验证后恢复索引原始字节，必须与真实游戏扫描证据分别记录。

该原生入口从既有扫描样本开始，不能单独证明“首次没有索引直接按方向提取”已通过。首次范围使用 `verify-asset-workbench-scope-native.mjs`，设置上述构建、插件、启动器、Python、游戏与 B 盘工作目录变量；`APMM_ASSET_SCOPE_REFERENCE` 指向已验证的角色101大立绘五张 PNG 基准，仅读基准且不复制其索引。该入口在两个全新副本中分别操作加载和直接提取，核对 `coverage: none → scoped`、零计数静态方向、真实 PNG 摘要、范围增量保留和没有提交全量扫描。只读输入和 PNG 校验集中在 `asset-workbench-scope-native-inputs.mjs`。

无索引的浏览器交互由 `verify-asset-workbench-scope-ui.mjs` 覆盖，使用同一 Vite 与真实 PNG 夹具。准备零包读取与提取仅访问所需闭包由插件来源回归单独验证；原生脚本的 IPC 日志不冒充文件访问追踪。新的 UI/未分类素材仍需用户显式深度扫描。单元测试、浏览器、原生与实际安装分别验收。
