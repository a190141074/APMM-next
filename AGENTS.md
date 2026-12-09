# APMM Next 协作入口

- 新会话先读项目维护版 [apmm-next-modding](skill/apmm-next-modding/SKILL.md) 和 [开发指南](docs/CONTRIBUTING.md)。集中入口为 [skill 文档索引](skill/INDEX.md)，应用职责和资产位置见 [源码导航](docs/FILE-MAP.md)，借鉴来源见 [参考项目表](docs/REFERENCE-PROJECTS.md)。
- `skill/` 是本项目的工作流 Markdown 和 skill 维护源，Codex 用户级同名 skill 是安装副本。修改后执行 `pwsh -File tools/sync-apmm-skill.ps1` 与 `pwsh -File tools/sync-apmm-skill.ps1 -Check`；有差异先核对，不让安装副本覆盖项目文档。
- 宿主测试源码、专用夹具和验收脚本集中在 `test/`，按 [测试入口](test/README.md) 分层；新增或迁移时同步运行入口及引用，独立插件与 vendor 保留各自边界。
- “继续”先从本仓 `reports/` 中按编号和标题找到对应任务，核对上一阶段的接续入口和当前 Git、版本及产物。独立任务结项前写入本地编号报告，续做追加原报告。见 [任务报告](docs/CONTRIBUTING.md#任务报告)。
- “推送”同步同一源码提交到 CNB 和 GitHub。“发新版”采用 [发行规范](docs/RELEASING.md) 的 CNB 主站和 GitHub 兜底流程。先准备可审查的目标与影响，远端写入前确认授权。
- 用户明确要求 Codex 预览或批注时，按 [Codex 预览](docs/CONTRIBUTING.md#codex-预览) 打开当前应用并保留预览服务。
- 敏感操作前必须确认具体目标和影响。当前对话已明确覆盖的授权可以继续使用，报告或 skill 的历史叙述本身不能作为授权。测试、构建和浏览器资料放在 B 盘，不清理共用缓存或用户数据。

## 独立插件与文档归档

AI 资产维护统一从同级 `../APMM-asset-tools/` 进入，先读其 [资产库规则](../APMM-asset-tools/docs/LIBRARY.md)。先查 library/ 并核对来源，缺失或过期部分在 B 盘生成；校验后自动入库可复用成果，再结束任务。archive/ 只读登记、旧证据不改写，入库不授权删除 B 盘原件。资产库只服务开发维护，用户安装的应用和插件仍自包含。

宿主目录为 `APMM-next-desktop`，完整文档入口为 `docs/README.md`，开发指南为 `docs/CONTRIBUTING.md`，许可正文为 `docs/legal/`。同级 `../APMM-plugin-asset-tool/` 和 `../APMM-plugin-ui-preview/` 各自维护插件源码、测试、依赖和专属构建工具；宿主只维护协议、安装、IPC 与集成验收。插件构建从对应项目根执行 `node tools/build.mjs`，资产分类同步在资产插件根执行 `python tools/sync-definitions.py`，参数以该项目 README 为准。机器报告和临时产物保存在源码外的 B 盘，人工报告使用本项目 Git 忽略的编号 `reports/`。纯文档、skill 与目录整理不升版。
