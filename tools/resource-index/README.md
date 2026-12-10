# 独立资源索引工具

工具使用 Node 内置 `crypto`、Python 标准库及现有 `tools/archive.py`，不新增运行依赖。生成和签名分开，签名只读取明确指定的 PEM 私钥，并核对指定的 Ed25519 公钥；不会自动发现生产私钥。

生成输入为宿主 `config/` 种子、来源目录的 `manifest.json`、原尺寸 PNG 及当前对应的逐图核验回执。回执要求 `manifestSha256`、完整 `entries`、`verifiedEntries`、`failedEntries`，逐项提供 `key/path/sha256/bytes/width/height/status="verified"`。工具仍重新读取全部 PNG 核对大小、SHA-256 与 IHDR 尺寸，回执不代替本轮文件核对，也不证明游戏当前行为。

```powershell
node tools/resource-index/cli.mjs build `
  --cache $SourceDirectory --verification $VerificationJson `
  --revision catalog-a --sequence 1 --heroes 307 `
  --out "$env:APMM_WORK_DIR/generator/payload-a"

node tools/resource-index/cli.mjs sign `
  --payload "$env:APMM_WORK_DIR/generator/payload-a" `
  --key $ExplicitPrivatePem --public-key $ExpectedPublicHex `
  --out "$env:APMM_WORK_DIR/generator/catalog-a.zip"
```

`--config` 可指定种子目录；未提供时使用当前源码 `config/`。`--app-range` 默认读取当前 `VERSION` 形成兼容要求，可显式使用如 `>=0.4.29 <0.5.0` 的范围。`--python` 可指定 Python；未提供时使用 `APMM_TEST_PYTHON` 或 `python`。

`--professional <JSON>` 可追加调用方明确提供的 `{sources,relations,spriteRegions,layouts}` 专业资料。重复对象身份、未知引用、图集边界或来源修订/摘要冲突会被拒绝；现有 `partial/needs-review` 状态原样保留，工具不猜测界面节点或槽位。证据单独记录该专业输入的 SHA-256。

旧资源完整身份、显示资料及预览映射保持；有本轮已核验 PNG 的既有槽位更新来源摘要。默认构建合并全部已声明部位，包括角色、怪物、卡面、筹码、装扮与道具；`--heroes` 仅用于限定角色或地块的局部验收。Hero 前缀本身不证明角色归属：使用已有实体资料或同批明确 Monster 纹理确认怪物。未知 UI 与图集继续登记为来源，不建立猜测槽位。

资料目录只产生 `catalog.json/index.json`，签名后增加十六进制 `index.sig`。ZIP 平铺且仅包含这三个文件，不含任何 PNG。新槽位声明 `preview:false`，缺图不会制造下载预览映射。`sources` 保留来源摘要、尺寸、独立快照及可确认的资源引用；`relations` 连接已确认槽位。来源及可复用证据去掉机器路径，保持 `partial` 和 `currentGameEvidence="unverified"`；上游曾声明通过的状态仅作历史声明保留。

证据 JSON 默认位于资料目录旁的 `<目录名>-evidence.json`，也可用 `--evidence` 指定独立路径；它不进入 ZIP。资料目录与 ZIP 已存在时拒绝覆盖，输出不得位于输入资料目录内。

```powershell
node --test test/tools/resource-index/catalog.test.mjs `
  test/tools/resource-index/package.test.mjs test/tools/resource-index/cli.test.mjs
```

测试临时资料和密钥写入显式 `APMM_WORK_DIR/generator/tests`。工具测试、资料生成与临时签名证明无图库存及来源核验；实际 Rust 安装校验、当前版本激活、原生 UI 和游戏实机行为需分别验收。
