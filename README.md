<div align="center">

<img src="public/logo.svg" alt="APMM 图标" width="96" height="96" />

# APMM Next

**管理《吉星派对》（Astral Party）静态立绘 Mod，看清收藏了哪些、正在用哪一份。**

导入收藏 · 对照挑选 · 切换搭配 · 打包分享

![Windows x64](https://img.shields.io/badge/Windows-x64-6477dc?style=flat-square) [![License: GPL-3.0-only](https://img.shields.io/badge/License-GPL--3.0--only-555?style=flat-square)](LICENSE.txt)

**桌面与后端** ![Rust](https://img.shields.io/badge/Rust-000000?style=flat-square&logo=rust&logoColor=white) ![Tauri 2](https://img.shields.io/badge/Tauri-2-24c8d8?style=flat-square&logo=tauri&logoColor=white) ![WebView2](https://img.shields.io/badge/WebView2-0078d4?style=flat-square) ![Tokio 1](https://img.shields.io/badge/Tokio-1-333333?style=flat-square)

**界面与交互** ![React 18](https://img.shields.io/badge/React-18-149eca?style=flat-square&logo=react&logoColor=white) ![TypeScript 5](https://img.shields.io/badge/TypeScript-5-3178c6?style=flat-square&logo=typescript&logoColor=white) ![Tailwind CSS 4](https://img.shields.io/badge/Tailwind%20CSS-4-06b6d4?style=flat-square&logo=tailwindcss&logoColor=white) ![Radix UI](https://img.shields.io/badge/Radix%20UI-161618?style=flat-square&logo=radixui&logoColor=white) ![Lucide](https://img.shields.io/badge/Lucide-f56565?style=flat-square&logo=lucide&logoColor=white)

**数据与通信** ![TanStack Query 5](https://img.shields.io/badge/TanStack%20Query-5-ff4154?style=flat-square&logo=reactquery&logoColor=white) ![TanStack Virtual 3](https://img.shields.io/badge/TanStack%20Virtual-3-d97706?style=flat-square) ![Serde 1](https://img.shields.io/badge/Serde-1-8a5a44?style=flat-square) ![ts-rs 10](https://img.shields.io/badge/ts--rs-10-3178c6?style=flat-square) ![Reqwest 0.13](https://img.shields.io/badge/Reqwest-0.13-00897b?style=flat-square)

**构建与验证** ![Node.js 22](https://img.shields.io/badge/Node.js-22-5fa04e?style=flat-square&logo=nodedotjs&logoColor=white) ![pnpm 11](https://img.shields.io/badge/pnpm-11-f69220?style=flat-square&logo=pnpm&logoColor=white) ![Vite 6](https://img.shields.io/badge/Vite-6-646cff?style=flat-square&logo=vite&logoColor=white) ![Vitest 3](https://img.shields.io/badge/Vitest-3-6e9f18?style=flat-square&logo=vitest&logoColor=white) ![Playwright 1.56](https://img.shields.io/badge/Playwright-1.56-2ead33?style=flat-square)

**[下载 APMM](https://cnb.cool/astral-weird-egg/astral-party-mod-manager-assets)** · [GitHub 备用下载](https://github.com/a190141074/APMM-next/releases) · [更新日志](CHANGELOG.md) · [反馈问题](https://github.com/a190141074/APMM-next/issues)

[界面预览](#界面预览) · [主要功能](#主要功能) · [下载与安装](#下载与安装) · [开始使用](#开始使用) · [常见问题](#常见问题) · [技术栈](#技术栈)

</div>

APMM 是一个面向 Astral Party 的静态立绘 Mod 管理器。把下载的 PNG 或 Mod 包导入资源库，在同一部位保留多份替换图，对照原版选出喜欢的一份；将搭配存成预设，之后切换或恢复，也能选中收藏打包分享。支持角色、卡面、怪物、筹码，以及「更多」中的道具、骰子、地块、鼠标、抽卡主题和活动与商店等资源。

**当前支持静态立绘 Mod，后续将扩展动态贴图与动画支持。**

0.4.25 汇集了 0.4.11 之后的桌面更新：PNG 可直接拖到具体部位或通过「添加候选」入库；批量导入支持审查、部分失败重试和中断后继续；移除候选可在回收站恢复。局部预设可选择具体部位，投稿支持多图，原图与候选的大图对比也会跟随窗口调整。右上角与侧栏的「任务进程」集中显示后台结果、未读提醒和更新回执。

**本次发行主程序与资源列表的下载预览包。资产工具、游戏 UI 预览和裁切工具等独立插件仍不发布新版本，也不随主程序打包。** 已有插件按其签名清单和实际能力继续使用。

## 界面预览

以下为资源管理、预设和制包的界面示例，使用现有 Mod 样本；预设为在隔离预览中创建的演示搭配。

### 对照挑选，看清当前应用

![APMM Mod 管理：原版与真实 Mod 候选并列，标明当前应用，随时选择替换或还原](docs/images/resources.png)

原版和已收藏的 Mod 放在一起，高亮边框标出当前使用的图片。点击候选应用，点击原版还原；也可以搜索、筛选或批量管理。

### 保存搭配，切换前查看变化

![APMM 预设演示：查看搭配范围以及保存图片与当前图片的对照](docs/images/presets.png)

为整套搭配或指定部位保存预设。切换前先看清哪些图片会改变，不必逐个寻找、重新选择。

### 选好内容，再打包分享

![APMM Mod 包导出：查看真实 Mod 缩略图和资源归属，勾选要分享的内容](docs/images/packages.png)

按资源挑选要导出的 Mod，核对图片和数量后再打包；可按需附带应用状态，方便接收者选择是否沿用搭配。

## 主要功能

| 功能                    | 可以做什么                                                                             |
| ----------------------- | -------------------------------------------------------------------------------------- |
| **静态立绘 Mod 资源库** | 按分类、角色和部位浏览；同一部位保留多份候选，对照原图后应用，也可随时恢复原版。       |
| **导入与分享**          | 导入 PNG、APMod 和旧版 Mod 包；支持加密包、分卷、多包导入队列及批量导出。              |
| **搭配预设**            | 保存全局搭配或局部组合，应用前查看变更清单，方便在不同风格之间切换。                   |
| **APX 补丁管理**        | 按游戏渠道检查适配版本，安装、还原或导出补丁，安装前自动备份。                         |
| **创意工坊与投稿**      | 浏览社区作品；开启作者模式后编辑资料和封面，导出投稿包交给维护者审核。                 |
| **预览与原图**          | 按需下载浏览用预览图；通过独立资产工具，从本地游戏提取保留尺寸和透明度的 PNG 原图。    |
| **自己的工作区**        | 切换亮暗主题，编辑、导入和导出配色，调整预览尺寸、侧栏与动画偏好。                     |
| **导入恢复与候选回收**  | 查看导入审查结果，中断后继续处理；在回收站恢复移除的候选，冲突时保留现场供核对。       |
| **旧库接续与更新**      | 接续旧版资源、设置和预设，补齐缺失候选；在右上角或侧栏「任务进程」查看进度与更新回执。 |

## 下载与安装

目前提供 **Windows x64** 版本，运行需要 [Microsoft Edge WebView2](https://developer.microsoft.com/microsoft-edge/webview2/)。普通使用无需安装 Node.js、Rust 或 Python。

优先从 **[CNB 下载页](https://cnb.cool/astral-weird-egg/astral-party-mod-manager-assets)** 获取版本与资源。当前发行版本为 **0.4.25**：

| 版本              | 下载                                                                                                                                                                          | 适合谁                                       |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| **安装版（MSI）** | [下载 0.4.25 安装版](https://cnb.cool/astral-weird-egg/astral-party-mod-manager-assets/-/git/raw/main/releases/0.4.25/windows-x86_64/APMM-0.4.25-windows-x86_64.msi)          | 日常固定使用，希望通过系统安装和卸载。       |
| **便携版（ZIP）** | [下载 0.4.25 便携版](https://cnb.cool/astral-weird-egg/astral-party-mod-manager-assets/-/git/raw/main/releases/0.4.25/windows-x86_64/APMM-0.4.25-windows-x86_64-portable.zip) | 希望解压即用，将程序和数据放在同一个文件夹。 |

- **安装版**：运行 MSI，按向导安装。用户数据保存在 `%LOCALAPPDATA%\APMM`。
- **便携版**：解压 ZIP，打开 `APMM-0.4.25` 文件夹，运行 `astral-mod-manager.exe`。用户数据保存在程序旁的 `data` 文件夹。
- **备用渠道**：[GitHub Releases](https://github.com/a190141074/APMM-next/releases)。两边的发布进度可能不同，请核对所选页面的版本号。

每个 CNB 发行包旁均有同名 `.sha256` 校验文件，GitHub Release 提供 `SHA256SUMS.txt`。安装版与便携版使用各自的更新包；0.3.36 自动更新使用 `legacy-bridge`，本地 0.3.39 测试版使用独立的 `compat-0.3.39`，均保留原 `data`。详细范围见[安装与更新指南](docs/UPDATING.md)。

## 开始使用

1. **连接游戏**：启动 APMM，进入「设置 → 目录与资源」，自动检测或手动选择游戏目录。
2. **准备 APX**：进入「APX 插件」，选择自己的游戏渠道，确认补丁适配版本后安装。静态立绘 Mod 需要 APX 支持。
3. **准备预览**：按启动提示下载预览图，或在「设置 → 目录与资源」点击「下载预览图」。需要制作 Mod 或查看无损原图时，使用「插件市场」管理已有的独立资产工具；本次不提供新插件包。
4. **导入并应用**：通过顶部「Mod 包」入口导入 PNG 或 APMod，核对资源归属和内容。APMod 可选择导入时应用，也可仅加入资源库，之后在资源页点击想使用的图片即可应用。
5. **保存搭配**：在「预设」中保存当前组合；切换前先查看变更清单。想恢复时，选择原版或使用「还原所选」，无需先提取原图。

APX 的可用性取决于游戏渠道与适配版本。**Steam 国际服暂不支持 APX；Android 仅支持导出补丁后在设备上安装**，并不表示 APMM 可在 Android 上运行。

### 从旧版迁移

首次启动可选择旧版 `data` 目录；进入工作区后，也可在「设置 → 目录与资源 → 接续旧资源库」检查旧库。请选择含有 `library.json` 的 **data 文件夹**。

迁移先复制并校验旧库，保留旧目录；新版已有资源时补齐缺失候选。迁移不会重新向游戏应用 Mod，也不复制已安装的辅助插件。完成后请核对资源库、游戏目录和插件状态。同目录覆盖更新直接沿用当前 `data`，无需再次迁移。详细步骤见[旧版数据迁移与恢复](docs/MIGRATION.md)。

## 常见问题

### 预览图和原图有什么区别？

下载的预览图用于资源列表浏览和选择，采用质量 50 的有损 WebP，保留原尺寸和透明度；需要编辑的无损 PNG 原图需通过资产工具从自己的游戏安装中提取。当前客户端与旧客户端分别读取完整和兼容资源清单，旧资源包与下载地址继续保留。资源列表预览包与「游戏 UI 预览」插件分别发行。

### 必须安装资产工具吗？

不必。导入和应用静态立绘 Mod 无需资产工具；提取本地原图时才需要它。资产工具作为独立插件安装，支持离线插件包，主程序不内置其运行时。

主程序提供三栏图片资产工作台，但范围加载、直接提取等功能取决于已安装插件的实际能力。旧插件保留基础提取入口，缺少新能力时会提示升级，不会自动退回全量扫描。本轮不发布新版资产工具，也不提供新的游戏 UI 预览或裁切插件包；已有插件与保存方案的兼容边界见[图片资产工作台](docs/ASSET-WORKBENCH.md)。

### 导入的 Mod 为什么没有生效？

先检查游戏渠道、目录和 APX 安装状态，再确认目标候选是否已应用。APMod 导入时若未勾选「应用包内所选 Mod」，只会加入资源库。下载预览图、切换浏览对象或迁移旧库也不会自动应用 Mod。

### 如何更新？会丢失原来的资源库吗？

在「设置 → 更新」检查新版本，点击「安装更新并重启」。安装版和便携版分别使用对应的更新包，正常更新会保留用户数据；便携更新启动失败时会回滚程序文件。手动更新便携版时，退出旧程序，将新包 `APMM-0.4.25` 文件夹内的程序文件复制到原程序目录，保留原 `data`，避免再嵌套一层文件夹。更新结果与恢复问题可在「任务进程」查看；详细操作及失败恢复见[安装与更新指南](docs/UPDATING.md)。

## 文档与开发

| 想了解什么               | 从这里开始                                                  |
| ------------------------ | ----------------------------------------------------------- |
| 安装、自动更新与恢复     | [安装与更新](docs/UPDATING.md)                              |
| 接续旧版资源与 Mod 包    | [迁移指南](docs/MIGRATION.md)                               |
| 完整文档索引             | [文档导航](docs/README.md)                                  |
| 开发环境、运行和验证     | [开发指南](docs/CONTRIBUTING.md)                            |
| 技术架构与源码位置       | [架构](docs/ARCHITECTURE.md) · [源码导航](docs/FILE-MAP.md) |
| 发行包、下载源与预览资源 | [发行规范](docs/RELEASING.md)                               |
| 参考项目与采用范围       | [参考项目表](docs/REFERENCE-PROJECTS.md)                    |

### 技术栈

| 层次               | 主要技术                                                                     | 在 APMM 中的用途                                                                     |
| ------------------ | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| 桌面内核           | **Rust · Tauri 2 · WebView2 · Windows API**                                  | 原生窗口、前后端 IPC、文件系统与 Windows 桌面集成。                                  |
| 界面与交互         | **React 18 · TypeScript 5 · Tailwind CSS 4 · Radix UI · Lucide**             | 页面与组件、类型检查、样式、交互控件和图标。                                         |
| 资源查询与列表     | **TanStack Query 5 · TanStack Virtual 3**                                    | 资源与任务查询快照、缓存失效、长列表虚拟化。                                         |
| 后端任务与通信     | **Tokio · Serde / serde_json · ts-rs · Reqwest**                             | 后台任务、JSON 序列化、Rust 到 TypeScript 的 DTO 类型生成与网络请求。                |
| 图像与压缩包       | **image · zip**                                                              | PNG / JPEG / WebP 图像处理，以及 Mod 包与发行资源的压缩、解压。                      |
| 包加密与校验       | **AES-GCM · Argon2 · SHA-256 · Ed25519 · Windows 凭据管理器**                | 加密 Mod 包、密码派生、文件摘要、签名验证与默认密码凭据存储。                        |
| 构建与验证         | **Node.js 22 · pnpm 11 · Cargo · Vite 6 · Vitest 3 · Playwright · Prettier** | 依赖管理、开发服务、构建、规则测试、界面验收与格式检查。                             |
| 可选资产工具       | **Python 3.12+ · UnityPy · Pillow · PyInstaller**                            | 读取本地 Unity 资产、提取原图、处理预览与打包独立工具。                              |
| 工坊维护与可选服务 | **Python · cryptography · FastAPI · Pydantic · Uvicorn**                     | 本地投稿审核与目录签名；FastAPI / Uvicorn 提供可选 HTTP 服务，普通投稿流程无需部署。 |

**可选资产工具** ![Python 3.12+](https://img.shields.io/badge/Python-3.12%2B-3776ab?style=flat-square&logo=python&logoColor=white) ![UnityPy](https://img.shields.io/badge/UnityPy-1.25-555?style=flat-square) ![Pillow](https://img.shields.io/badge/Pillow-12-3776ab?style=flat-square) ![PyInstaller](https://img.shields.io/badge/PyInstaller-6-3776ab?style=flat-square)

**可选工坊服务** ![FastAPI](https://img.shields.io/badge/FastAPI-009688?style=flat-square&logo=fastapi&logoColor=white) ![Pydantic 2](https://img.shields.io/badge/Pydantic-2-e92063?style=flat-square&logo=pydantic&logoColor=white) ![Uvicorn](https://img.shields.io/badge/Uvicorn-4051b5?style=flat-square)

具体版本以 `package.json`、`src-tauri/Cargo.toml` 和各工具的锁文件为准。前端位于 `src-ui/`，桌面后端位于 `src-tauri/`；资产工具位于同级独立项目 `../APMM-plugin-asset-tool/`，UI 预览插件位于 `../APMM-plugin-ui-preview/`，工坊维护工具位于 `workshop-service/`。

准备好[开发指南](docs/CONTRIBUTING.md)所列环境后，在仓库根目录运行：

```powershell
pnpm install --frozen-lockfile
pnpm tauri:dev
```

欢迎通过 [GitHub Issues](https://github.com/a190141074/APMM-next/issues) 反馈问题或提出建议。报告问题时，请附上 **APMM 版本、安装方式、游戏渠道、复现步骤和相关日志或截图**，并移除密码、令牌等私人信息。源码同步维护于 [GitHub](https://github.com/a190141074/APMM-next) 与 [CNB](https://cnb.cool/astral-weird-egg/APMM-next)。

## 致谢与许可

感谢 Tauri、React、Radix UI、Tailwind CSS、TanStack、Lucide 等开源项目及其贡献者。

APMM 的开发也参考了以下项目：

- [旧版 APMM](https://github.com/a190141074/AstralPartyModManager)：历史兼容能力、应用图标与吸猫动画。
- [NapCatQQ-Desktop](https://github.com/NapNeko/NapCatQQ-Desktop)：设置布局、页面切换及更新交互参考。
- [JASM](https://github.com/Jorixon/JASM)：模组管理体验参考。
- [AstralParty.Toys](https://github.com/higashitaniyume/AstralParty.Toys)：元数据缓存与启动扫描思路参考。
- [WorkshopUploaderMod](https://github.com/BAKAOLC/STS2-WorkshopUploaderMod)：投稿资料、预览图与提交流程参考。

具体采用范围与来源见[参考项目表](docs/REFERENCE-PROJECTS.md)。

本项目以 **[GPL-3.0-only](LICENSE.txt)** 分发。第三方组件与运行库保留各自许可，详见 [NOTICE](docs/legal/NOTICE.md) 和 [第三方声明](docs/legal/THIRD_PARTY_NOTICES.md)。游戏资源及玩家作品的权利归各自权利人所有。
