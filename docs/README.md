# 文档导航

本目录保存长期有效的使用、开发、兼容和发行指南。人工任务报告使用项目内 Git 忽略的编号 `reports/`；机器报告、临时截图与构建产物保存到源码外的 B 盘，不并入公开指南。

公共资料的独立更新、签名格式与资产／裁切／布局关联见 [独立资源索引](RESOURCE-INDEX.md)。

| 类别 | 唯一正文 |
| --- | --- |
| 用户入口 | [项目说明](../README.md)、[安装与更新](UPDATING.md)、[迁移与恢复](MIGRATION.md)、[资源分类与装扮](RESOURCE-CATALOG.md)、[图片资产工作台](ASSET-WORKBENCH.md)、[游戏界面预览](UI-PREVIEW.md) |
| 开发与验证 | [开发指南](CONTRIBUTING.md)、[测试入口](../test/README.md)、[架构与不变量](ARCHITECTURE.md)、[源码导航](FILE-MAP.md)、[Mod 交互与换机整合](MOD-INTERACTION.md) |
| 发布与来源 | [发行规范](RELEASING.md)、[参考项目](REFERENCE-PROJECTS.md)、[更新记录](../CHANGELOG.md) |
| 导入与安全维护 | [导入会话、候选回收与启动故障壳](RECOVERY-AND-IMPORT.md) |
| 许可与归属 | [项目许可](../LICENSE.txt)、[归属说明](legal/NOTICE.md)、[第三方声明](legal/THIRD_PARTY_NOTICES.md) |
| Agent 工作流 | [协作入口](../AGENTS.md)、[skill 索引](../skill/INDEX.md)、[维护版 skill](../skill/apmm-next-modding/SKILL.md) |
| 独立插件 | [资产工具](../../APMM-plugin-asset-tool/README.md)、[UI 预览插件](../../APMM-plugin-ui-preview/README.md) |

宿主项目为 `APMM-next-desktop`。同级 `APMM-plugin-asset-tool` 与 `APMM-plugin-ui-preview` 各自维护源码、测试、依赖、许可和专属构建工具；宿主只维护插件协议、安装、IPC 与集成验收。目录示例以工作区根为基准，运行命令以对应项目根为工作目录。

新增规范更新对应唯一正文并同步本索引；不要为每轮验收再增加零散公开 Markdown。文档和目录整理不递增应用或插件版本。
