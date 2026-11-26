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

搜索、缩略图和目录扫描基准随对应生产阶段单独接入；没有对应生产实现时不启用其测试或门禁。每轮测试前后记录 B 盘余量、任务目录大小及共享 target 变化。

移动测试文件时同步相对导入、mock 目标、`import.meta.url`、Python `__file__` 和 PowerShell `$PSScriptRoot`；Rust 保留私有测试接线，不扩大生产可见性。

完整开发与验收流程见 [开发指南](../docs/CONTRIBUTING.md)。
