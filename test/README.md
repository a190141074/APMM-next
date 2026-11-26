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
