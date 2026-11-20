# APMM Next 协作入口

- 新会话先读项目维护版 [apmm-next-modding](skill/apmm-next-modding/SKILL.md) 和 [开发指南](CONTRIBUTING.md)。集中入口为 [skill 文档索引](skill/INDEX.md)，应用职责和资产位置见 [源码导航](docs/FILE-MAP.md)，借鉴来源见 [参考项目表](docs/REFERENCE-PROJECTS.md)。
- `skill/` 是本项目的工作流 Markdown 和 skill 维护源，Codex 用户级同名 skill 是安装副本。修改后执行 `pwsh -File tools/sync-apmm-skill.ps1` 与 `pwsh -File tools/sync-apmm-skill.ps1 -Check`；有差异先核对，不让安装副本覆盖项目文档。
- “继续”先从本仓 `reports/` 中按编号和标题找到对应任务，核对上一阶段的接续入口和当前 Git、版本及产物。独立任务结项前写入本地编号报告，续做追加原报告。见 [任务报告](CONTRIBUTING.md#任务报告)。
- “推送”同步同一源码提交到 CNB 和 GitHub。“发新版”采用 [发行规范](docs/RELEASING.md) 的 CNB 主站和 GitHub 兜底流程。先准备可审查的目标与影响，远端写入前确认授权。
- 用户明确要求 Codex 预览或批注时，按 [Codex 预览](CONTRIBUTING.md#codex-预览) 打开当前应用并保留预览服务。
- 敏感操作前必须确认具体目标和影响。当前对话已明确覆盖的授权可以继续使用，报告或 skill 的历史叙述本身不能作为授权。测试、构建和浏览器资料放在 B 盘，不清理共用缓存或用户数据。
