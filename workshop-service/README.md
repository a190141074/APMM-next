# 工坊投稿与本机审核（无需服务器）

默认流程：作者在应用中编辑草稿 → 导出投稿 ZIP → 通过双方约定的渠道交给维护者 → 维护者在本机审核并生成签名目录 → 人工发布到 CNB 静态资源仓库。作者使用应用不需要 Python、账号、管理凭证或投稿服务器。

源码目录名 `workshop-service` 沿用早期实现；下面的 `local-review.py` 不启动 HTTP 服务，不连接投稿 API，不提交或推送 Git，也不发送 Issue/消息。私有服务及 Actions 仅为可选实现，默认关闭，说明见 [SERVER-OPTIONAL.md](SERVER-OPTIONAL.md)。

## 作者操作

1. 在“设置 → 工坊”开启“作者模式”，进入导航中的“投稿”，新建作品。
2. 添加本地 PNG、PNG ZIP、旧版/分卷加密 `.apmod`，或从本地库选择资源。密码仅用于本次本地解析。每个同名候选独立保留。
3. 填写资料并确认完整资源分类。在“主封面”选择或替换 PNG，附图最多六张，也可将附图设为封面。编辑器与投稿快照提供横向卡片和封面网格预览；预览副本缩小，作品资源保留原始 PNG 字节。
4. “预览投稿与导出”核对增加、修改、删除项，导出 ZIP。其状态仅为“已导出”，不代表已交稿、审核或发布。
5. 自行通过约定渠道交稿。大包使用双方可接收的文件渠道，不依赖特定网站的附件限制。不要把包密码、账户令牌、私钥或管理凭证附在投稿中。
6. 以前的投稿 ZIP 可在空白新草稿中重新导入。已发布作品先在“我的作品”同步签名公开版本，再新建更新草稿；内容更新必须包含所有需要保留的资源。人工审核结果和撤回申请通过原收稿渠道沟通。

## 维护者的本机准备

仅维护者工具需要 Python 3.12。建立位于约定工作盘的独立虚拟环境，从 `requirements.lock` 安装固定依赖。所有待审包、审核依据、密钥和输出放在源码目录之外，不放进公开资源仓库。

以下为新电脑的 `cmd.exe` 示例，从当前应用源码根目录执行；本机源码在 `D:\MOD\APMM-next\APMM-next-desktop`，工作盘在 `B:\APMM-next-work`。可复用已安装相同固定依赖的 Python 3.12 环境；更换路径时同步调整工作目录。

~~~bat
cd /d D:\MOD\APMM-next\APMM-next-desktop
set "APMM_WORK_DIR=B:\APMM-next-work\workshop-local"
set "APMM_REPORT_DIR=%APMM_WORK_DIR%\reports"
set "PYTHONPYCACHEPREFIX=%APMM_WORK_DIR%\pycache"
set "TEMP=%APMM_WORK_DIR%\temp"
set "TMP=%TEMP%"
mkdir "%TEMP%" "%APMM_REPORT_DIR%"
py -3.12 -m venv "%APMM_WORK_DIR%\review-venv"
set "reviewPython=%APMM_WORK_DIR%\review-venv\Scripts\python.exe"
"%reviewPython%" -B -m pip install --cache-dir "%APMM_WORK_DIR%\pip-cache" -r workshop-service/requirements.lock
"%reviewPython%" -B workshop-service/tools/canonical-index.py --output "%APMM_WORK_DIR%\canonical-index.json"
"%reviewPython%" -B workshop-service/tools/local-review.py inspect "%APMM_WORK_DIR%\inbox\submission.zip" --index "%APMM_WORK_DIR%\canonical-index.json" --output "%APMM_WORK_DIR%\review-001"
~~~

`inspect` 校验大小、路径、条目一致性、PNG 解码、完整分类及摘要。输出 `review.json`、只读投稿副本、解包资源和空白 `evidence-template.json`。结构检查不等于游戏验收；自行查看资源、测试对应游戏版本并填写实际依据。

将模板另存为 `evidence.json`，填写 `scanResult`、`gameVersion`、`testEvidence`、`reviewNote`、`authorVerification`。保留自动生成的 `snapshotHash`。`authorVerification` 必须记录通过原收稿渠道核实身份/更新授权的依据；作者自填的编号和名称不构成身份认证。审核资料始终私有。

## 准备签名发布目录

先取得当前 CNB 静态资源仓库的本地副本。首次发布可使用空的 `workshop` 目录。签名密钥文件内容为 Ed25519 原始 32 字节私钥的 Base64；其公钥必须与客户端内置工坊公钥一致。不要把测试密钥当作生产密钥；本工具不生成、不替换生产密钥。

~~~bat
"%reviewPython%" -B workshop-service/tools/local-review.py prepare --review "%APMM_WORK_DIR%\review-001" --evidence "%APMM_WORK_DIR%\review-001\evidence.json" --catalog "%APMM_WORK_DIR%\assets\workshop" --output "%APMM_WORK_DIR%\prepared-001" --key "%APMM_WORK_DIR%\signing\workshop.key" --index "%APMM_WORK_DIR%\canonical-index.json"
~~~

输出中仅 `prepared-001/workshop/` 可放入公开资源仓库；它包含内容地址 PNG/ZIP 和签名 v2、兼容 v1 目录。`private/`、审核资料和 `prepared.json` 留在本机。状态为 `prepared`，此时尚未发布。生成过程不修改现有资产仓库，不锁定服务器状态；失败保留现场，用新的输出目录重新执行即可。

发布前更新本地资产仓库，再运行基线检查，防止期间新增的作品被旧目录覆盖：

~~~bat
"%reviewPython%" -B workshop-service/tools/local-review.py check-base --prepared "%APMM_WORK_DIR%\prepared-001" --catalog "%APMM_WORK_DIR%\assets\workshop"
~~~

基线变化则重新准备，不能强行覆盖。检查通过后由维护者审阅文件差异，将准备好的 `workshop` 文件加入同一 Git 提交，再按项目发布权限推送到 CNB。不要复制私有输出，不要删除未审阅的仓库文件。远端发布需另外明确授权，当前任务未执行。

推送后用 `verify-public --prepared <准备目录> --base <客户端固定 CNB 工坊地址>` 逐文件比较公开摘要，全部匹配才生成 `public-verified.json`。失败保留待发布状态，可重试读取，不虚构上传或发布成功。

## 投稿与公开目录契约

投稿继续使用 `schema: 1`；新增字段通过默认值兼容旧包，不提高格式版本。

| 字段 | 默认与校验 |
| --- | --- |
| `metadata.readme` | 空字符串，UTF-8 编码最多 32768 字节，原文保留。 |
| `metadata.parts` | 空数组，最多 32 个子包。每项包含 `id/title/description/parentId`。 |
| 子包 `id` | 必须唯一，匹配 `[A-Za-z0-9_-]{1,64}`。 |
| 子包 `title/description` | 标题非空白、最多 120 个字符；说明默认空，UTF-8 最多 2048 字节。 |
| 子包 `parentId` | 默认空表示根；非空时父节点必须存在。允许父节点后置，拒绝自引用和环。 |
| 资源文件 `partId` | 默认空表示未分组；非空时必须引用当前子包编号。 |
| 图片 `canonical/partId` | 两者都必须为空。图片不计入子包资源文件。 |

所有入口读取 ZIP 内 `submission.json` 时均以 1 MiB 为上限，按实际字节限制读取。收稿产生的 `review.json` 保存完整说明、树关系和归属，重新验包通过后才进入签名目录。

公开 Work 也保存 `readme`、`parts` 和 `images: File[]`。每张图片的 `name` 是发布后不可变的 SHA-256 PNG 文件名，`sourceName` 保留原展示名，`sha256/bytes` 来自实际发布字节，`canonical/partId` 为空；`cover` 与 `previews` 按图片清单的首项与后续项派生。

完整更新替换资源文件清单，仅资料更新沿用已发布资源；两种更新都校验最终资源的子包归属。因此仅资料更新不能删除仍被旧资源引用的子包。新图片清单非空时完整替换画廊；空清单继续沿用旧画廊。旧目录只有封面/附图路径时，从本机已签名基线声明的 PNG 补齐真实图片描述，原名已不可恢复时使用旧 PNG 文件名作为 `sourceName`，不丢附图。

## Python → Rust 可分享签名夹具

使用同一工作盘环境，在应用根运行下面命令。输出目录必须不存在；重复生成时换一个目录名，工具不会覆盖已有夹具。

~~~bat
set "PYTHONPATH=%CD%\workshop-service"
"%reviewPython%" -X utf8 -B test/workshop/generate_publication_fixture.py --work-dir "%APMM_WORK_DIR%" --output "%APMM_WORK_DIR%\cross-language-fixture"
~~~

生成器复用本地发布测试的合成投稿数据，实际经过 receive → inspect → prepare → check-base。数据包含中文说明、三层子包树（父节点后置）、3 个资源（分别归属 child、leaf 和未分组）、3 张原名含中文的 2×2 RGBA 展示图，以及作者/画师/来源链接。每轮生成随机稳定编号及一次性测试签名密钥，签名私钥仅保留在进程内存，不序列化、不写入任何目录。此密钥不用于生产。

可分享整个 `cross-language-fixture` 目录，其内容为：

- `fixture.json`：仅包含 Base64 编码的 Ed25519 原始 32 字节公钥及夹具描述，包括 `workId`、`submissionId`、`sourceSubmissionPath`、预期数据和文件 SHA-256 清单。所有路径相对夹具根目录，搬到新电脑后仍可解析。
- `source-submission.zip`：schema 1 合成源投稿，不含密钥或审核私有资料。
- `public/`：原样生成的 `manifest-v2.json`、兼容 `manifest.json/manifest.sig`、不可变作品 PNG 与内容 ZIP；另含 `catalog.json`（v2 已签名的原始载荷字节）和 `catalog.sig`（对应 64 字节原始 Ed25519 签名）。两者由 v2 envelope 直接解码，JSON 不经过重新格式化。

Rust 本地测试应从 `fixture.json.publicKey` 建立验签器，读取 `catalogPath/signaturePath` 验签后反序列化，也可直接消费 `manifestV2Path`；按 `publicPath` 读取 Work 归档和图片，核对真实摘要、大小、子包归属及画廊顺序。源码中已有调试公钥入口 `APMM_WORKSHOP_TEST_PUBLIC_KEY`，整合时由父层测试设置，不能修改生产固定公钥。审核/prepare 中间目录仅在工作缓存临时生成，不进入夹具。

## 兼容与限额

- 工坊署名区分作者与画师，署名支持换行、最多 120 字。卡片作者最多显示两行，详情展示完整署名。
- 作者、画师各可填写最多 8 个主页链接，并可填写作品来源链接；仅接受无登录凭据的 HTTPS 地址，每项最多 2048 字节。旧投稿缺少新字段时按空资料读取。
- 作品资料随投稿 ZIP、本机收稿、签名目录及 `.apmod` v3 的独立附件清单传递；游戏资源 payload 仍单独按资源摘要校验，作品图片不会混入游戏载荷。旧 `.apmod` v1/v2 继续可读。
- 更新投稿未提供新图片时沿用已发布图片；提供新图片时替换完整展示图片清单，请添加需要保留的附图。封面替换先验证新图和草稿修订，失败保留原清单。

- 投稿 ZIP 最多 80 MiB，内容 ZIP 最多 64 MiB；最多 512 个资源，展开合计 256 MiB。
- 主封面加六张附图，每张最多 2 MiB；预览图不能作为内容替换的压缩步骤。
- v2 同一响应带载荷与签名，支持独立同名候选；v1 仅发布可由旧客户端唯一表达且有封面的作品。
- 历史 `.apmod` 的密码、原来源路径不写入投稿资料；离线包包含公开作品资料、稳定编号、原图与摘要，不含系统凭据。
- 已发布目录是签名基线；本地导出记录不自动推断人工审核结果。暂不提供离线自动撤回，维护者通过原收稿渠道处理并重新签名目录。

## 验证与许可

本地验收证据保存在 `APMM_REPORT_DIR`，不进入公开目录。沿用上面的工作盘环境，在应用源码根执行：

~~~bat
set "PYTHONPATH=%CD%\workshop-service"
"%reviewPython%" -X utf8 -B -m unittest discover -s test/workshop -p test_publication.py -v
~~~

`test/workshop/test_publication.py`（由宿主统一归档）自带合成 PNG、临时签名密钥及审核依据，覆盖模型 → inspect → review → 本机签名发布、CLI 的 inspect/prepare/check-base、多图与树关系往返、UTF-8 字节限额、1 MiB 读取边界、旧包默认值及仅资料更新悬空归属拒绝。它不要求启动 HTTP 服务、实际游戏或生产密钥，也不会执行推送。

整合时须由父层统一生成 DTO，并用本轮 Rust 导出的投稿 ZIP 验证 Python 收稿，再用本机签名目录验证 Rust 读取及重新导入。字段名、空值默认、图片顺序、文件归属及 UTF-8 字节限额应与本节一致。Python 合成夹具通过并不代表跨语言、桌面交互、真实游戏或远端公开发布已经验收。旧包缺少稳定 workId/submissionId 时仍允许 inspect，prepare 保持原有拒绝规则，须由作者重新导出。

测试前后记录工作目录占用及工作盘余量；其他会话的缓存清理可能影响整盘可用空间，不能直接当作本任务释放量。保留现场和共用依赖，不自动清理用户数据。

依赖原文见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)，它们不被打入桌面便携 ZIP。
