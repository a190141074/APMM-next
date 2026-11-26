# Mod 作品资料、投稿与换机整合

本指南说明作品资料如何随 Mod 在本地库、包、作者模式和工坊之间流转，以及另一台电脑从 GitHub 获取源码后必须一起整合的协议。它维护功能约定和接续方法；实际交付版本、源码基线摘要、测试结果与整合包由父任务在本地编号报告中记录。本文不把命令清单当作验证成功记录，也不预设最终版本号。

## 使用时会看到什么

- **任务结果**：优先显示能够从后端结果确认的数量、路径、阶段和逐项原因；原始结构可在诊断中展开。入库、应用到游戏、导出、下载和公开发布是不同阶段。只有数量的旧结果不能推断每个文件都已应用；无法识别的结果应保留诊断入口。
- **导入冲突明细**：在原页面对照已有候选与准备导入的候选，核对资源身份、摘要和失败原因，可定位条目、从本次选择移除、仅采用本槽的某项，并在接入会话的入口重新预检。同槽不同内容可以同时作为候选入库；选择变化及预检不代表已写入游戏。已完成条目的决定保持锁定，失败保留问题供继续处理。
- **筛选和选择**：资源页“当前结果已选”、资源组数、资源数、Mod 文件数各有明确单位。跨筛选保留的隐藏选择单独提示，不参与当前结果的操作；全选和取消当前结果只改变当前结果。组内任一部位处理中时整组跳过，避免拆散配对资源。包内操作也应以当前入口显示的选择范围核对，不用某个全局总数代替实际提交项。
- **作品资料**：在包预览、导入审查、候选 Mod 信息、作者草稿和工坊详情中查看作品标题、简介、使用说明、多图和子包层级。候选自身的归属与整件作品的说明同时保留。包内可包含多套作品资料，展示时应按资料及来源分组。

上述交互继续使用既有任务、会话和事务入口。待导入收件箱不属于本组功能范围。Crosscore 仅作为交互设计启发，未复制其代码；采用边界参见[参考项目表](REFERENCE-PROJECTS.md)。

## 一套 Library authority 与 Provenance 契约

本地候选资料以 Library 中的 `FileEntry.info` 为权威，持久记录写入 `library.json`。界面快照、任务结果、作者预览与可重建缓存负责展示或转换，不能反向成为另一套候选资料真源。游戏应用状态仍以成功提交的工作区状态为准，详情见 [Mod 交互约定](MOD-INTERACTION.md)。

这里的 **credits** 指作者、画师和来源署名，实际字段使用现有 `Provenance`；不要再增加一套并行的 `credits` 对象。

| 数据 | 字段与用途 | 分享边界 |
| --- | --- | --- |
| 署名和来源 | `Provenance.author/artist/authorUrls/artistUrls/sourceUrl/version` | 可随包和投稿传递；署名、链接与自填作品编号不构成身份认证 |
| 整件作品资料 | `Provenance.publication`，类型为 `PublicationInfo` | 保存标题、简介、使用说明、子包树和有序展示图引用 |
| 当前候选的归属 | `Provenance.partId` | 引用同一份 `publication.parts` 中的稳定编号；空字符串表示主包或未分组 |
| 本机备注 | `CandidateInfo.note` | 只在本机候选资料中维护，不放入公开投稿、工坊目录或普通 apmod 来源资料 |
| 游戏载荷身份 | 分类、实体、部位、`canonical` 和内容哈希 | 用于候选定位、分类与应用；不能由作品标题、图片名或子包标题推导 |

`PublicationInfo` 只有五组字段：`title`、`description`、`readme`、`parts`、`images`。`readme` 是可分享的使用说明；本机备忘写入 `note`。前端以文本显示说明，不把内容当作可执行 HTML。

`publication` 与 `partId` 必须成对读取、保存、校验和合并。没有作品资料时，`partId` 只能为空；不能沿用另一套作品树中的同名编号。候选信息编辑使用打开时基线、最新 Library 值和当前草稿进行三方合并，其中“作品资料与子包归属”作为一个字段处理。出现冲突时不部分写入，让用户选定后重新提交，避免旧窗口覆盖并发修改。

### 子包是有稳定编号的层级

每个 `PublicationPart` 包含 `id/title/description/parentId`。规则如下：

1. 一件作品最多 32 个子包；`id` 在作品内唯一，长度 1–64，只使用英文字母、数字、下划线和连字符。
2. `parentId: ""` 表示直接属于主包；非空值必须引用现有节点。允许多级结构和父节点后置，禁止自引用和任何环。
3. 标题改名、节点移动或界面排序时保留 `id`。不要根据数组位置或显示名称重新编号。
4. 游戏资源的非空 `partId` 必须属于当前作品树。删除节点前先处理引用它的资源；空归属不是名为 `default` 的虚拟子包。
5. 层级用于组织作品与说明，不能据此推断游戏槽位、互斥规则、自动安装顺序或自动应用行为。

例如，下面表示“主包 → 外观 → 夏日外观”；某个文件的 `partId: "summer"` 引用叶节点，其他未分组文件使用空字符串：

~~~json
{
  "publication": {
    "title": "示例作品",
    "description": "作品简介",
    "readme": "安装前请阅读作者说明。",
    "parts": [
      { "id": "appearance", "title": "外观", "description": "", "parentId": "" },
      { "id": "summer", "title": "夏日外观", "description": "可选外观", "parentId": "appearance" }
    ],
    "images": []
  },
  "partId": "summer"
}
~~~

### 图片附件与游戏 PNG 分开

作品画廊最多 **7 张**，首张为封面，其余最多 6 张；每张最终 PNG 的上限为 **2 MiB（2,097,152 字节）**。顺序属于资料，替换封面、调整顺序及重新导出时应保留用户决定。

`PublicationImage` 使用 `name/sha256/bytes` 引用图片。`name` 是图片描述中的名称，不是允许任意读取的本机路径；图片内容以 SHA-256 寻址，桌面端存入应用数据目录下的 `publication/images/<sha256>.png`。读取时校验长度、摘要与 PNG 内容，缺失时应重新导入原包或添加图片，不能用同名游戏文件补齐。

作者草稿及投稿中的展示图使用文件描述，但其 `canonical` 和 `partId` 均为空。作品展示图不能同时作为游戏载荷、资源槽位或子包资源。生成展示副本只改变附件副本；原始游戏 PNG 的字节、尺寸和内容哈希继续由原有资源流程管理。

| 限制 | 协议含义 |
| --- | --- |
| `readme` ≤ 32,768 UTF-8 字节 | 按编码后的字节计数，不能用 JavaScript 字符串长度代替；中文同样适用 |
| `parts` ≤ 32 | 子包标题非空，最多 120 个字符；子包说明最多 2,048 UTF-8 字节 |
| `images` ≤ 7 | 每项必须引用合法 PNG，大小大于 0 且不超过 2 MiB |
| 桌面作品资料 ≤ 256 KiB | Rust 对序列化作品资料有整体限额，作者元数据也有整体限额 |
| `submission.json` ≤ 1 MiB | 桌面导出和 Python 收稿均按实际读取字节限制，不只信 ZIP 声明大小 |

作者与画师署名在投稿中各最多 120 个字符，各最多 8 个主页链接。链接只能是无登录凭据的 HTTPS 地址，每项最多 2,048 字节。候选本机编辑边界与投稿约束并非完全相同；从库复用到作者模式后仍需重新执行投稿校验。

## 从库或包复用到作者模式

推荐先在库中核对候选及来源，再在作者模式的新草稿中选择要复用的资源。库选择保留完整资源身份与内容哈希，同一物理 PNG 被多个槽位引用时也要明确选择槽位，不能仅按文件路径去重。

作者复用遵守以下规则：

- 同批所选资源中的非空作者、画师、来源链接、版本及署名链接必须一致；非空作品资料也必须一致。冲突时报错并提示分开复用，不能按遍历顺序静默挑选一件作品。
- 来源用于补齐草稿空字段，已手工编辑的非空字段优先。若草稿已有子包树，与来源的非空树不一致时应使用空白草稿复用。
- 文件继承来源的 `partId`；画廊为空时可复用来源图片。图片需从受控附件存储读取并验证；整批结果仍需通过作品树、资源归属和图片边界校验。
- `note` 不进入复用的公开来源资料。导入旧投稿 ZIP 时使用空白草稿，并保留稳定作品编号及更新基线；不能仅凭作者名称认定更新权。

提交前在“预览投稿与导出”核对说明、画廊顺序、子包路径、全部资源分类与增加/修改/删除项。完整内容更新要包含所有希望保留的文件。

## apmod 的显式附件协议

普通 apmod 继续使用自己的包清单及导入事务。可分享资料来自候选的 `provenance`，本机 `note` 不随之导出。作品图片必须由清单显式声明；不能扫描 ZIP 中的所有 PNG 并猜测哪个是封面。

| 包内字段 | 作用 |
| --- | --- |
| `files[].provenance` | 保存署名、版本及该候选的 `partId` |
| `publications` | 按资料内容摘要去重的作品资料表，避免同一长说明随每个资源重复写入 |
| `files[].publicationRef` | 引用上表的一项，读取时水合回 `provenance.publication` |
| `attachments[]` | 显式声明 `path/sha256/bytes`；图片路径为 `attachments/<sha256>.png` |

去重引用是包存储细节，进入预览、候选资料和会话恢复前应先水合，再按统一的 `Provenance.publication/partId` 契约校验。拒绝不存在或摘要不符的引用、同一项同时内嵌与引用作品资料、未被引用的资料项。

附件需与作品图片引用一致，同摘要图片只保存一份；相同摘要的大小声明不能冲突。读取时验证路径、条目重名、缺失附件、未声明附件、真实字节数、SHA-256 及 PNG 内容，并计入资源与附件合计数量、展开体积。作品图片不作为可应用的资源条目，也不从 `attachments/` 推导 `canonical`。

包预览、审查队列、恢复会话、普通导入/导出和作者复用都要使用这组扩展。不要仅修改包写入器，而让恢复或另一种包读取路径忽略图片。

## 本地投稿、人工审核与静态签名目录

默认流程是作者导出投稿 ZIP，经双方约定的渠道交给维护者；维护者本机验包、人工审核、生成静态签名目录，然后另行发布。作者使用桌面应用不需要维护者的 Python、签名密钥或服务器账号。可选 HTTP 服务不是完成这一流程的前置条件。

1. **导出**：ZIP 中的 `submission.json` 使用现有 `schema: 1`，包含 `workId/submissionId/metadata/metadataOnly/baseRevision/files/images`。文件描述包含 `name/sourceName/canonical/partId/sha256/bytes`。资源与图片分别列于 `files`、`images`。
2. **收稿检查**：`local-review.py inspect` 校验路径、条目、大小、摘要、PNG 和分类，生成绑定快照摘要的 `review.json` 及审核依据模板。作者自行填写的编号不构成认证；维护者通过原收稿渠道核对作者身份与更新授权。
3. **人工审核**：填写真实扫描结果、游戏版本、测试依据、审核意见和身份核对依据。结构校验成功不能代替内容审核与游戏验证。
4. **准备目录**：`prepare` 重新验包，核对稳定编号、快照摘要及 `baseRevision`，在新的工作目录中生成签名产物。仅 `prepared/workshop/` 是公开内容；私钥、证据、`private/` 和 `prepared.json` 留在本机。准备完成的状态是 `prepared`。
5. **发布与回读**：更新本地资产仓库后执行 `check-base`。基线变化时重新准备；审阅差异后，按当前对话明确授权发布静态目录，再回读公开目录。已导出、已交稿、已审核、已准备和已发布应分别记录。

公开 Work 保留 `readme/parts/images`，资源保留 `partId`。图片使用内容地址文件名，`sourceName` 保留展示名；`cover` 与 `previews` 分别从有序图片清单的首项与后续项派生。客户端验证签名目录后仍校验资源与附件，不因签名存在而跳过摘要检查。v2 使用 `manifest-v2.json` 的载荷与签名封装；兼容 v1 的 `manifest.json/manifest.sig` 只覆盖旧客户端能够表达的作品，不能假设两个目录作品集合相同。

完整流程及真实参数见[工坊本机审核指南](../workshop-service/README.md)和 [local-review.py](../workshop-service/tools/local-review.py)。公开目录签名密钥必须匹配客户端公钥；临时测试密钥只用于合成夹具，不得替换生产公钥或进入交接包。

### metadataOnly 校验最终保留的文件

`metadataOnly: true` 的投稿不携带新的游戏资源，但它最终保留已发布文件及这些文件的 `partId`。发布者必须拿**最终文件清单**对照新 `parts` 校验，不能只检查本次为空的 `files`。

例如，已发布文件引用 `summer`，本次仅资料更新却删除该子包，应拒绝发布。若确实需要移除或重新归属该子包，需在完整内容更新中一并提交最终文件清单。未发布作品不能仅更新资料。

新投稿的图片清单非空时替换整套画廊；为空时沿用原画廊。因此更新时需要保留的图片应包含在新清单中，不能把空数组当作“清空所有旧图”的指令。

## 旧格式的默认读取

新增资料应使用 `serde(default)` 与 Python 对应默认值保持兼容，不把“旧包没有提供”误写成自动生成的内容。

| 旧记录缺少的字段 | 读取语义 |
| --- | --- |
| `Provenance.publication` | 没有作品资料；领域/界面按可空值处理 |
| `partId` | 空字符串，主包或未分组 |
| `readme`、子包 `description/parentId` | 空字符串 |
| `parts/images` | 对应资料类型中的空数组 |
| apmod `publications/attachments`、文件 `publicationRef` | 空表、空列表、空引用，仍走旧载荷读取 |
| 旧工坊只有 `cover/previews` | 保留受控图片路径读取；本机发布器从签名基线声明的 PNG 重建真实图片描述 |

旧署名、主页和来源字段缺失时按空资料读取。旧工坊文件缺少 `partId` 时，完整更新和仅资料更新都按空归属处理。旧投稿缺少稳定 `workId/submissionId` 时可供检查；发布准备仍要求稳定编号，应由作者重新导出。

上述兼容性描述的是新实现读取旧资料；旧客户端是否理解新增作品资料与显式附件，需单独核对。不要因为外层格式编号相同便宣称所有旧客户端都能完整往返新增字段。

## 另一台电脑从 GitHub 获取源码后的整合

优先使用带 `.git` 的 GitHub 正式检出，并在修改前检查当前分支、提交、`VERSION` 与未提交改动。GitHub 源码压缩包可能没有 `.git`；本轮开发副本属于这种情况。无 Git 时，父任务提供的基线文件清单、前后内容哈希和源码摘要用于核对文件，**它们不是 Git 提交 SHA**，不能据此宣称远端已经同步。

整合包由父任务统一准备。先比对基线和目标机器已有修改，逐组处理冲突；不要把本轮整个目录直接覆盖到另一台电脑，也不要根据本文猜测最终 PATCH。最终版本、变更清单、删除/迁移映射和验证证据以父任务交接为准。

### 必须作为一组合并的文件

| 组 | 主要源码入口 | 合并时核对 |
| --- | --- | --- |
| 权威候选资料与校验 | `src-tauri/src/management_types.rs`、`storage.rs`、`candidate_management.rs`、`candidate_management/info_merge.rs`、`publication.rs`、`publication/assets.rs` | 来源/备注边界，作品树与归属成对合并，图片内容存储与读取 |
| 包、队列与恢复 | `src-tauri/src/packages.rs`、`packages/publication_metadata.rs`、`packages/attachments.rs`、`package_session.rs` 及相关导入会话 | 去重、水合、显式附件、候选资料及旧包默认值 |
| 作者模式 | `src-tauri/src/author.rs`、`author/`；`src-ui/modules/author/`、`hooks/useAuthorDraft.ts`、作者页面与服务 | 草稿、资源归属、资料复用、图片顺序、快照与离线恢复一致 |
| 工坊与投稿发布 | `src-tauri/src/workshop/`；`workshop-service/workshop_service/{models,inspection,publication,local_review,publisher}.py`；对应 CLI 与锁文件 | Rust/Python 字段名、空值、字节限制一致；仅资料更新检查最终文件引用 |
| 界面和领域规则 | `src-ui/core/domain/{taskResults,importConflicts,resourceSelection,packagePublications}.ts`、相关模块、hooks、共享 Publication 组件与样式 | 结果不推断成功，冲突可就地处理，筛选计数与操作范围一致，说明/多图/子包贯通 |
| DTO、IPC 与浏览器传输 | `src-ui/core/ipc/generated/`、`commands.ts`、相关 services/mock；`src-tauri/src/lib.rs` 的注册面及 `tools/sync-ipc.mjs` | Rust DTO 与生成 TypeScript 同批更新；新图片命令、候选保存返回值和前端调用一致 |
| 测试与集中迁移 | `test/`、Rust 的 cfg/path 接线、`test/vitest.config.ts`、`package.json` 中脚本及活跃文档引用 | 保留 0005 迁移；不把测试和夹具放回旧目录，不扩大生产可见性 |

此表是职责导航，不是完整补丁清单。只复制界面组件会缺后端校验与附件；只复制 Rust DTO 而保留旧生成类型、IPC 或 Python 模型，会造成跨语言字段丢失或拒收。先合并 Rust 类型和注册面，再按项目现有流程生成 ts-rs DTO 与 IPC 常量，并检查实际差异；不要手写一个简化 TypeScript 类型掩盖遗漏。IPC 常量生成工具 `node tools/sync-ipc.mjs` 会写入源码，应在目标分支完成整组源码合并后执行并审阅。

同时保留 **0001** 的顺序队列、同槽防重入、事务后 `WorkspaceDelta`、revision 合并与动效/减少动画约定。不要让新任务面板或作品资料刷新恢复为每次操作都读取整个工作区，也不要让迟到结果覆盖新状态。相关基线见 [MOD-INTERACTION.md](MOD-INTERACTION.md)。**0005** 的测试集中迁移与本轮新增用例一起合并；本地 `reports/` 是忽略目录，GitHub 拉取后未必存在，需要父任务另行提供交接。

### 环境和精简验证入口

先阅读 [CONTRIBUTING.md](CONTRIBUTING.md#换机开发环境) 与 [test/README.md](../test/README.md)，核对 `package.json` 的 `packageManager` 和本机工具链。本机工作盘为 `B:/APMM-next-work`；另一台电脑使用用户实际约定的位置。其他机器按实际目录配置；不要复用旧源码路径或覆盖既有安装。

以下是 **cmd.exe** 示例，在应用源码根执行，先将首行改为本机独立工作目录。依赖已按锁文件准备后再执行检查；Python 命令需要按工坊指南安装 `workshop-service/requirements.lock` 中的固定依赖。此清单不代表这些检查已经运行或通过。

~~~bat
set "APMM_WORK_DIR=B:\APMM-next-work\publication-integration"
set "APMM_REPORT_DIR=%APMM_WORK_DIR%\reports"
set "APMM_VITE_CACHE_DIR=%APMM_WORK_DIR%\vite-cache"
set "TEMP=%APMM_WORK_DIR%\temp"
set "TMP=%TEMP%"
set "npm_config_cache=%APMM_WORK_DIR%\npm-cache"
set "CARGO_HOME=%APMM_WORK_DIR%\cargo-home"
set "CARGO_TARGET_DIR=%CD%\src-tauri\target-msvc"
set "PYTHONPYCACHEPREFIX=%APMM_WORK_DIR%\pycache"
mkdir "%TEMP%" "%APMM_REPORT_DIR%"
pnpm check:layout
pnpm typecheck
pnpm test
set "PYTHONPATH=%CD%\workshop-service"
python -X utf8 -B -m unittest discover -s test/workshop -p test_publication.py -v
~~~

pnpm store/virtual store、Python 虚拟环境和安装缓存也应按开发指南放到源码外。可复用本机已确认的依赖与工具链路径，不必为复现示例重新下载；新增测试、辅助模块与固定夹具进入 `test/`，日志、截图、浏览器 profile、覆盖率和构建产物进入本轮工作盘。每轮实际测试或构建前后按 skill 记录空间占用与余量，不清理其他任务的共用缓存或用户数据。

Rust 定向入口仍是 `pnpm rust:test --lib <模块过滤条件>`，例如 `publication`；Windows 包装器使用 `APMM_RUST_BIN` 与 `APMM_VSDEV` 定位 Rust 和 Visual Studio 环境，先核对 `tools/cargo.mjs` 与本机路径。浏览器交互入口为 `node test/acceptance/verify-mod-interaction-ui.mjs`，它自行启动隔离 Vite 并注入模拟数据，不要求复用当前预览服务。该脚本使用 APMM_WORK_DIR 指定的源码外目录，并对实际工作盘记录空间；需要系统 Chrome。运行前核对本机依赖和工作目录，不将脚本适配视为已完成浏览器验收。命令的完整条件以测试入口文档和当前脚本为准。

### 交付时逐层填入证据

父任务或接手机器应记录每项的实际命令、工具链、结果及外置证据路径；未执行项保持“待验证”。至少覆盖以下边界：

- 旧包默认值；说明 UTF-8 字节上限；7 张/2 MiB 图片边界；子包重复编号、缺失父节点、成环和悬空资源归属拒绝。
- 库/包 → 作者草稿 → 投稿 ZIP → Python 收稿、审核准备 → 签名目录 → Rust 工坊读取与重新导入；核对署名、说明、层级、文件归属、图片顺序和真实摘要。
- apmod 导出/导入及会话恢复的资料水合和附件验证；失败不把附件当游戏资源，不丢失本机备注边界。
- 多作品混选复用拒绝、已有草稿字段优先、仅资料更新保留文件引用检查，以及并发编辑的冲突处理。
- 任务结果未知结构、入库成功但应用失败、冲突重新预检失败、隐藏选择、处理中整组跳过；0001 的增量竞态、防重入和减少动画回归。

Python 合成夹具、前端单元测试和浏览器模拟各自只证明对应层面。**GNU 检查不能替代正式 MSVC 便携构建；浏览器模拟不能替代原生 WebView2、真实 IPC、系统文件对话框或游戏验证。** 最终 PATCH、正式构建报告、原生验证、公开发布回读和用户验收结果由父任务补入总交接，本文不预填成功结论。
