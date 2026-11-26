# 资源名称与分类维护

工具复用同版官方配置引用，仅生成有真实纹理目录证据的运行时槽位。没有可靠简体字段或存在共享引用时保持未知；既有人工名称、完整槽位、分组与候选状态优先。

证据位于 `config/catalog-evidence/`，保留原表、具名纹理目录、脱敏身份和迁移前后摘要。来源为游戏 3.3.0 的 `candidate` 快照；目录与程序集摘要为 `recorded-not-rehashed`。描述文件指向同级独立资产工具，缺失时如实记录 `file-unavailable`。本工具不读取游戏、不导出图片、不操作用户库，也不依赖旧工程缺失的 `pages-final/catalog.json`。

从宿主工程根运行：

```powershell
# 默认只读预演。
node tools/id-name-catalog/build.mjs
# 明确写入应用配置，随后调用同级资产工具原有分类同步入口。
node tools/id-name-catalog/build.mjs --apply
# 定向配置与再生回归。
node --test --test-concurrency=1 test/tools/id-name-catalog/*.test.mjs
```

可用 `--report B:/APMM-next-work/任务目录/报告.json` 保存机器报告；父目录需预先存在，报告不得进入宿主或独立资产工具源码。

`sections.json` 继续由宿主维护。新增正则须同时兼容 JavaScript、Rust regex 和 Python re，不能引入 Rust 不支持的前瞻。同步副本只由同级 `APMM-plugin-asset-tool/tools/sync-definitions.mjs` 生成，不恢复旧工程的内嵌插件路径。

`test/tools/id-name-catalog/fixtures/legacy-identities.json` 是迁移前全部 2,187 条目录记录的稳定字段摘要，只约束旧目录身份与配置状态。真实候选保留由 Rust 的 `workspace_catalog` 定向测试验证，Node 检查不能代替原生 WebView 或实际游戏验收。
