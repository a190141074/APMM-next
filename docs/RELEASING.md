# 发行与预览资源

源码仓库保存可复现构建所需的源码、配置、资源、工具和许可。机器报告使用源码之外的 `APMM_REPORT_DIR`，默认在工作盘的 `reports/<版本>/`。人工任务报告使用 [项目内忽略目录](CONTRIBUTING.md#任务报告)。

## 目标与操作

| 用途                | 目标和入口                                                                                               |
| ------------------- | -------------------------------------------------------------------------------------------------------- |
| CNB 源码            | `cnb` → `astral-weird-egg/APMM-next` 的 `main`，HTTPS Git + CNB 访问令牌                                 |
| GitHub 源码         | `origin` → `a190141074/APMM-next` 的 `main`，HTTPS Git + 已配置的凭据                                    |
| CNB 应用与预览      | `astral-weird-egg/astral-party-mod-manager-assets` 的 `main`，客户端读 `config/cnb.json` 指定的 raw 路径 |
| GitHub 应用兜底     | `a190141074/APMM-next` Releases，标签 `v<版本>`，标题 `APMM <版本>`                                      |
| GitHub 原图预览兜底 | `a190141074/AstralPartyModManager-Previews` Releases，标签 `preview-v<N>`                                |

发行物用途如下：MSI 是普通固定安装包；portable ZIP 是普通便携版；legacy-bridge 仅供已发布的 0.3.36 自动升级；compat-0.3.39 仅供本地 0.3.39 测试版升级。标准下载页只推荐 MSI 和 portable ZIP，两个兼容 ZIP 放在旧版维护区域。

“推送”同步同一源码提交到两个源码仓。先检查工作树与暂存范围，逐项核对改动和公开文件，执行 `node tools/audit-source.mjs`、`git diff --check` 和对应定向检查。向用户列出待推 SHA、两端分支目标与当前差异，按授权推送明确的 refspec，再通过 `git ls-remote` 回读两个 `refs/heads/main`。遇到分叉先查范围。两端以快进同步，已公开历史和版本标签保持原样。普通推送的目标范围仅含 `main`。

## 账户预检

从应用根运行以下命令检查本机凭据。应用仓和资产仓分别传入自己的本地 checkout 与待核对的完整提交 SHA。

```powershell
pwsh -File tools/Upload-GitHubReleaseAssets.ps1 -Repository App -ProbeAuth
pwsh -File tools/Upload-GitHubReleaseAssets.ps1 -Repository Previews -ProbeAuth
pwsh -File skill/apmm-next-modding/scripts/Push-Cnb.ps1 -Repository Source -Checkout '<应用仓>' -Commit '<源码 SHA>' -ProbeAuth
pwsh -File skill/apmm-next-modding/scripts/Push-Cnb.ps1 -Repository Assets -Checkout '<资产仓>' -Commit '<资产 SHA>' -ProbeAuth
```

GitHub 优先用工作盘 `B:\APMM-next-work\credentials\github-token.txt` 中可选的细粒度令牌。未设置文件时，复用 Windows Git Credential Manager 已保存的 `a190141074` 登录。仅在没有可用登录时，由用户运行 `git credential-manager github login --device --username a190141074` 并完成设备授权。若工作盘存有已失效的令牌，则更新该文件，或确认改用现有 Windows 凭据。GitHub 源码推送前可用 `git push --dry-run --porcelain --no-verify origin <完整SHA>:refs/heads/main` 核对 Git 连接。

CNB 读取 `B:\APMM-next-work\credentials\cnb-token.txt`，使用 HTTPS Git 和用户名 `cnb`。预检使用 Git dry-run，不更新远端引用。确认鉴权失败时，由用户登录 CNB 并将有目标仓库 `repo-code` 读写权限的访问令牌存入该文件。两个渠道的令牌文件均支持单行值或唯一的 `Token:` 记录。凭据只在本机使用，避免在聊天或日志中传递。

## 同步版本标签

“发新版”还包括两端指向同一提交的 `v<版本>` 标签、CNB 资产仓和 GitHub Release。先将本轮源码 SHA 推到 CNB 与 GitHub 的 `main` 并回读确认相同；从该 SHA 创建一个本地注释标签。分别推送标签到 CNB 与 GitHub，再用 `git ls-remote --refs` 回读，确认两端标签对象一致，且本地 `git rev-parse refs/tags/v<版本>^{commit}`、两端标签都解析到该 SHA。只有标签验证完成后才创建或更新 GitHub Release。已有标签时先核对解析到的提交，已有版本路径的内容须与本轮摘要一致。预先整理可审核的发布说明、文件清单与目标。远端推送、上传草稿附件和公开发布按当前对话针对该目标的授权执行。

本地标签命令形式为 `git tag -a v<版本> <已验证的40位SHA> -m "APMM <版本>"`。CNB 源码标签使用项目 skill 的 `Push-Cnb.ps1 -Repository Source -Checkout <应用仓绝对路径> -Tag v<版本>`，先不加 `-Execute` 预检；获授权后再执行。GitHub 使用明确 refspec `git push origin refs/tags/v<版本>:refs/tags/v<版本>`。若任一目标已有不同标签，停止并核对，不强制更新标签。

新预览标签在独立的 GitHub 预览仓处理。从该仓工作副本运行 `git ls-remote origin refs/heads/main refs/tags/preview-v<N>`，确认 `origin` 指向预览仓并核对目标提交。缺少标签时，获授权后从该提交创建 `git tag -a preview-v<N> <预览仓SHA> -m "Preview bundles v<N>"`，再推送 `git push origin refs/tags/preview-v<N>:refs/tags/preview-v<N>`。回读标签与它指向的提交，再执行预览 Release 的 `Draft`。

## 应用发行

`APMM_DIST_DIR` 指向本轮版本的独立产物根目录，默认是工作盘的 `releases/<版本>/`。每次重新构建应使用新目录，脚本拒绝覆盖已存在的包或报告。

```text
releases/<版本>/
├── windows-x86_64/
│   ├── APMM-<版本>-windows-x86_64-portable.zip
│   └── APMM-<版本>-windows-x86_64.msi
└── compatibility/
    ├── APMM-<版本>-windows-x86_64-legacy-bridge.zip
    └── APMM-<版本>-windows-x86_64-compat-0.3.39.zip
```

便携 ZIP 解压后的结构为 `APMM-<版本>/`，其中直接放置主程序、更新助手、运行库和发行清单，许可文件放在 `licenses/`。外层文件夹用于避免解压后文件散落在用户当前目录；不要把程序文件再搬入 `app/` 子目录。更新器会依据 ZIP 内发行清单去除外层前缀，并将文件更新到现有程序目录。MSI 与两个旧版兼容 ZIP 的内部布局不随此调整。

每个包旁有同名 `.sha256`。标准下载页只展示便携 ZIP 与 MSI；旧版桥接与测试版兼容包放在单独目录，并说明适用的旧版本。

1. 以 `VERSION` 定版，按开发指南同步主程序配置和对应 `CHANGELOG.md` 标题。锁定本轮提交与输入摘要。在工作盘给 `APMM_DIST_DIR` 和 `APMM_REPORT_DIR` 分配新目录，执行 `node tools/build-portable.mjs`。
2. `APMM_BUILD_REPORT` 指向本轮便携构建报告，执行 `node tools/build-distributions.mjs`，派生 MSI 与兼容包。它核对输入摘要及 MSI 使用的二进制，拒绝混用旧构建。
3. 执行 `test/acceptance/verify-release.py`、`test/acceptance/verify-distributions.py`。MSI 可用 `test/acceptance/verify-msi.ps1` 在独立目录管理展开，不注册安装。原生界面验收使用独立 Windows desktop。
4. 核对源码审计、包内版本与白名单、安装身份、许可、隔离运行、实际字节数与 SHA-256。签名状态以实际证据为准，资产插件签名独立于主程序和 MSI。

## 准备与上线

在 B 盘隔离区使用已核对来源和基线的独立 CNB 资产 checkout。设置 `APMM_REPORT_DIR`，运行：

```powershell
python -X utf8 -B tools/prepare-release-assets.py --assets-repo <CNB资产仓> --distributions <本轮distributions.json> --github-dir <GitHub待发布目录>
```

预览有内容更新或目标渠道缺少该预览版本时，增加 `--previews <已审核预览构建的public目录>`；若只补发预览，增加 `--previews-only`，不提供 `--distributions`，可选 `--github-dir` 只生成预览附件 staging。预览专用模式不得生成或提交应用包及应用更新清单。预览构建固定为 WebP 有损编码 `lossless=False, quality=50, method=4`，不缩放；Pillow 未显式设置的 `alpha_quality` 使用默认值 100，编码后还会逐像素校验 alpha 通道与原图一致。来源记录和发行准备校验须证明编码参数正确。同一预览版本补齐另一渠道时复用审核过的同一批字节。检查本地 `publication-plan.json` 所列文件、阶段和目标。`remoteApplied: false` 表示只准备了本地文件。

1. CNB 资产仓按阶段显式暂存。先推版本目录及校验文件，必要时一并推预览 ZIP。每个阶段用 `Push-Cnb.ps1 -Repository Assets -Checkout <资产仓> -Commit <本阶段完整SHA>` 预检，获授权后加 `-Execute` 推送。用 `python -X utf8 -B test/acceptance/verify-cnb-publication.py --plan <publication-plan.json> --stage <编号>` 逐文件核对公网字节数和摘要，见到 `ALL_OK` 再进入下一阶段。编号从 1 起，按计划 `cnb.stages` 的顺序取值。再提交与核验预览清单，保留历史直链及原字节。
2. GitHub 应用草稿从 `application/v<版本>/` 取四类包、`SHA256SUMS.txt`、`update-manifest-v2.json` 和 `update-manifest.json`。将 `RELEASE-NOTES.md` 内容填入发布说明。新版清单使用同标签的 GitHub 附件地址。旧版清单沿用已验证的 CNB 桥接入口，0.3.39 测试版兼容包独立下载。
3. GitHub 预览草稿从 `previews/preview-v<N>/` 按计划取完整、v4 兼容及早期兼容 ZIP、三份预览清单及摘要。各代清单分别指向自己的固定集合。需要补齐预览时，先公开并核验该预览 Release，再公开应用 Release。
4. 使用 `tools/Upload-GitHubReleaseAssets.ps1` 和 `publication-plan.json` 完成 GitHub 发行。脚本通过 PowerShell 调用 GitHub REST API，创建草稿、上传附件、公开与核验均可在终端完成。

   | 参数              | 用途                                                                         |
   | ----------------- | ---------------------------------------------------------------------------- |
   | `-Action Check`   | 默认。只读核验本地计划、发布说明和附件的 SHA-256。                           |
   | `-Action Status`  | 读取远端发行状态与待上传附件。可附 `-ExpectedCommit` 核对标签。              |
   | `-Action Draft`   | 获授权后创建草稿，或续传现有草稿。跳过摘要及大小一致的附件，发现冲突则停止。 |
   | `-Action Publish` | 获授权后核对草稿标题、说明和全部附件，再公开。公开后下载并校验每个附件。     |
   | `-Action Verify`  | 无需登录，直接下载公开附件并校验字节数和 SHA-256。                           |

   每个动作传入 `-Repository App -PlanPath <publication-plan.json>`。应用的 `Draft` 与 `Publish` 再传入 `-ExpectedCommit <两端已同步的源码SHA>`。预览改用 `-Repository Previews`，可用 `-ExpectedCommit` 核对预览标签所指向的提交。旧参数 `-Execute` 只向已有草稿续传。上传后读取远端字节数和 SHA-256。若公开后的公网下载验证暂时失败，先读远端状态，再运行 `-Action Verify`。

5. 等完整预览和 GitHub 应用兜底验证通过，最后推送 CNB 新旧两份应用更新清单和相应下载说明。运行 CNB 回读命令（不传 `--stage`）验证全部阶段。核对两端当前清单与版本，预览另核条目数。记录两端 Git SHA、标签、附件与生效阶段。中途失败按实际远端状态续跑，保留已验证且摘要相同的文件。

根目录 `update-manifest-v2.json` 是新客户端入口，按安装身份选择标准包；`update-manifest.json` 是旧版桥接入口。发布工具使用完整 CNB 版本目录 URL。已被旧客户端或旧清单引用的平铺路径保留为兼容入口，不再用于放置新的常规发行物。

## 发行完成与中断接续

发行记录分别保存“源码和标签”“包已上传”“预览可用”“GitHub已公开”“应用更新入口已切换”“旧客户端可发现并升级”六项状态及证据。阶段回读成功只证明该阶段；本地 `publication-plan.json`、标签、下载包或预填收据的升级成功，均不能证明玩家能从公开入口检测到更新。只有完整渠道验证完成才能报告“已发布”。

发行、更新或公共资产任务开始时，主动检查上一轮编号报告和发布计划的未完成阶段，回读 CNB 当前新旧应用清单与 GitHub latest 公开附件。比较线上可发现版本、已上传包版本和本地目标版本，发现差异先定位未完成阶段；不要用本地 checkout 或旧报告替代当前公网。`remoteApplied: false` 只是准备工具的输出，实际进度以本轮逐渠道回读证据为准。

1. 核对原版本、源码 SHA、标签、不可变附件摘要及期间新增的工坊、插件和预览改动。续做使用最新资产 main，按原阶段精确暂存；不得将旧 checkout 整树推回覆盖新内容。相同版本已公开的文件只复用相同字节。
2. 按前文顺序完成尚未执行的阶段，每阶段记录提交、时间、文件与回读报告。中断或失败时保持整轮“未完成”，列出下一个明确动作；在已有授权范围内继续，新增敏感目标才请求确认。
3. 最后不带 `--stage` 运行 `verify-cnb-publication.py`，并以 `--report <工作盘新JSON>` 保存完整回读证据。指定阶段的 `STAGE_OK` 不能代替全部阶段的 `ALL_OK`。GitHub 按计划执行公开附件 Verify，并另核 latest 指向本轮正式版本而非仅有标签或草稿。
4. 使用最老受支持公开版本的真实二进制，在隔离目录调用其正常检测入口，读取它实际嵌入的源，确认显示目标版本、能下载对应安装类型的包。再走真实更新及新版启动确认，核对 data 与未知文件保留。至少覆盖本次涉及的 0.4.11；旧客户端可能选中任一较快来源，各旧入口都必须可用。注入收据或替换清单仅证明安装链，应与公网发现分开记录。
5. 将公共引用审查与可清理旧内容列入同一发行收尾，按下一节处理。最终报告同时列出完整验证、实际安装、待用户验收及仍未完成渠道；不把“上传完毕”写成“玩家已可更新”。

## 旧资产引用审查与清理

每次发行收尾和旧资产维护都主动生成保留、待清理清单，无需用户再次提醒。审查范围包括当前及受支持旧客户端内嵌的更新和预览入口、新旧公开清单、GitHub兜底附件、下载说明、工坊签名目录、插件目录，以及正在进行的发布计划。沿相对路径和完整 URL 递归核对真实引用；版本号旧、文件大或当前清单未直接引用，均不能单独证明可删。

保留所有活动引用的包及摘要、支持旧客户端的固定集合与桥接入口、仍在使用的工坊和插件内容。已明确下架且无活动引用的历史包、已被取代的应用发行目录和重复预览，登记为候选，写出每个仓库相对路径、大小、引用结论和恢复方式；不重写剩余包字节或签名。

在 B 盘保存 Git 基线和可恢复备份，确认最新远端及准确删除白名单后再执行删除与推送。仅移除已批准的跟踪路径，保留 Git 历史，不做强推、历史重写、整仓清理或共享缓存删除。需要回收远端 Git 对象存储时，另行说明历史仍占用空间及平台回收边界，不能把 main 上删除文件宣称为仓库历史已瘦身。清理后复跑引用闭包和公网清单、下载检查，确认支持的旧客户端仍可更新。

## 原图预览

本节适用于资源列表的下载预览包。游戏 UI 预览插件 `ui-preview` 独立打包，按 [插件发布流程](../../APMM-plugin-ui-preview/README.md#发布素材去重后编码-webp)制作。

预览与软件包独立更新，不能用界面截图或本机测试副本替代远端预览包。`tools/build-preview-bundles.py` 接受官方资产工具的 `maps/`、`outimg/`、`state.json`，逐张验证 PNG 来源摘要，沿用旧项目的有损 WebP 质量 `quality=50`，保留完整名称和原尺寸。编码搜索参数使用 `method=4`，平衡构建耗时和下载体积；旧转换器使用 `method=6`。Pillow 的 `alpha_quality` 参数未显式设置，采用默认值 100，构建器解码输出并校验 alpha 通道逐像素一致；这表示颜色有损而透明度无损。输出逐张校验格式、尺寸和透明通道，并在发布前抽样检查画质、统计实际下载体积。新输出必须使用空目录；PNG 原图保留在本地，不进入预览包。

当前游戏已移除但旧资源目录仍保留的项目，只能沿用已核对的历史预览，不能标记为本轮重新提取。其名单和来源摘要写入本地构建报告。

```text
preview-manifest-v5.json       当前客户端完整清单
preview-manifest-v4.json       0.4.11 等既有客户端的固定八组集合
preview-manifest.json          更早客户端的固定兼容集合
bundles/preview-v<N>/          当前完整包与独立命名的 v4 兼容包
bundles/*-compat.zip           更早客户端所需的平铺兼容入口
```

旧客户端的资源白名单和分组固定在其二进制中，不能直接给它们追加资源。新增完整集合使用独立的 `preview-manifest-v5.json`，CNB 与 GitHub 的当前客户端入口同步切换；既有 `preview-manifest-v4.json` 保留旧八组和 2187 个文件，更早的 `preview-manifest.json` 保留各自原集合。构建时从已核验摘要的旧包读取固定名单，不用当前分类反推旧归属。三套包复用同一份压缩 WebP 字节，不二次压缩；完整包按分类和角色部位供应用选择下载。每包仍须小于 256 MiB，不能用拆包替代压缩。已有版本目录、包和旧直链保持原字节。

上线顺序是预览包、摘要核验、三代预览清单。应用更新清单只能在相应的完整预览清单可读取后切换。各代客户端的 GitHub 兜底也分别读取对应清单，不能因相同资源版本号而混用。schema 2 的分包必须使用一致的数字版本，新清单同时写入顶层版本以兼容旧择源逻辑；当前客户端按实际分包版本选择最新清单，同版本沿用测速次序。发布完成必须回读公网清单和实际 ZIP，并重新核对大小、SHA-256 与文件数；本地准备完成不代表远端已生效。
