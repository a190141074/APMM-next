# 游戏界面预览插件

APMM Desktop 0.4.12 起，在插件市场安装可选的 `ui-preview` 插件，再到调试页查看游戏布局和 Mod 效果。主程序包不携带场景图片、字体或查看器脚本；未安装插件时不创建画布。插件与资产提取工具各自安装，运行预览无需 Python、UnityPy 或本地游戏文件。

在“插件市场”的“游戏 UI 预览”卡片中选择受信的插件 ZIP。安装器验证 Ed25519 签名、应用兼容范围、协议、所有文件的大小和 SHA-256，全部通过后切换当前版本。更新和卸载也在此卡片管理。安装任务归全局任务中心，离开市场后仍会继续。检查在线更新需要维护者配置签名更新源；本地安装与离线预览不依赖更新服务。

市场按“全部插件”“资源处理”“界面预览”分类展示。资产工具保留在线与离线安装、卸载、提取范围和资源检查；UI 预览包负责离线场景。分类标签、状态徽章、选择框和操作按钮复用主程序的共用组件。调试页只保留预览控制与前往市场的入口。

安装后可查看主菜单、角色、装扮、图鉴和名片五个页面。选择“官方 UI 布局”浏览随包场景；选择“Mod 效果”后，可切换随包原版、资源库中的具体候选、实际已应用目录。候选以完整应用槽位和文件哈希区分，临时预览不会修改资源库或游戏文件。“实际已应用目录”要求已配置的替换目录可读，并以其中的真实文件生成快照。

画布保留官方的几何、控制器、目录浏览、遮罩及替换位置检查；它展示静态 UI 和贴图效果，不模拟账号拥有状态、购买、领取、升级或游戏逻辑。来源的 `sourceStatus` 和资源版本保留在插件索引与构建报告中；包完整性校验不能代替游戏实机对照。

## 资源与生命周期

图片和字体按内容摘要去重。可选无损 WebP 编码保留尺寸和完整 RGBA 像素，只采用解码后逐字节一致且体积更小的结果。场景 JSON 保留原始字节，索引将逻辑路径映射到实际编码对象；原图哈希与编码对象哈希分别保存。此插件的像素保真规则独立于资源列表缩略预览的有损 WebP 发行规则。

查看器在 `sandbox=allow-scripts` 的 iframe 中运行，通过限定消息协议与宿主通信。它没有 Tauri IPC 或宿主 DOM 权限。Windows 使用 `http://apmm-preview.localhost/<安装标识>/viewer/index.html`，静态请求只允许签名清单中的文件；Mod 图片只通过会话声明的派生摘要读取。Windows 固定运行库补丁在 `vendor/wry` 中落实初始化脚本的 `for_main_frame_only` 标记，避免将主页面 IPC 初始化与密钥注入到预览子框架。

打开调试页时才创建 iframe，离开时销毁。画布按视口加载图片，仅为绘制的文本注册字体，并在节点回收、切页和卸载时清除相关资源。Mod 会话仅保存场景元数据、来源记录和派生覆盖图，复用插件中的官方素材；磁盘快照最多保留八份。卸载移除插件拥有的文件，保留资源库、Vault 和游戏替换目录。

数据目录均相对当前实例的数据根：

| 位置 | 内容 |
| --- | --- |
| `auxiliary/ui-preview/current` | 当前已验证插件的安装标识。 |
| `auxiliary/ui-preview/versions/<安装标识>/` | 插件清单、场景、对象和查看器。 |
| `assets/mod-previews/<会话标识>/` | 受控的 Mod 只读快照及覆盖图。 |
| `assets/mod-preview-exports/` | 显式离线导出创建的完整包。 |

## 维护与验证

查看器源代码维护在 `../APMM-plugin-ui-preview/viewer/`；离线构建、无损转换和签名打包见 [构建工具说明](../../APMM-plugin-ui-preview/README.md)。导入目录由构建参数提供，不把其他机器路径写入应用。签名工具要求本机密钥的公钥与现有信任根匹配，私钥不进入源码或 ZIP。

定向验证入口：

```powershell
node node_modules/vitest/vitest.mjs run src-ui/core/domain/uiPreview.test.ts src-ui/modules/uiPreviewHost.test.ts
node --test ../APMM-plugin-ui-preview/tests/runtime.test.mjs
node --test ../APMM-plugin-ui-preview/tools/build.test.mjs ../APMM-plugin-ui-preview/tools/package.test.mjs
node tools/cargo.mjs test --lib ui_preview_plugin
```

正式便携包构建后，配置 `APMM_BUILD_REPORT`、`APMM_UI_PREVIEW_ZIP`、`APMM_UI_PREVIEW_PAYLOAD`、`APMM_BACKGROUND_LAUNCHER` 和 `APMM_TEST_PYTHON`，运行 `node tools/verify-ui-preview-native.mjs`。该流程在 B 盘副本与独立 Windows 桌面验证真实安装、隔离画布、离线切页、来源快照和卸载。记录的 JS heap、DOM 或加载资源数量与整个应用的进程内存不同，性能结论须标明具体测量口径。
