# 最终便携程序的独立资料验收

运行 node test/acceptance/verify-resource-index-native.mjs --plan 查看输入要求，--execute 使用最终发行 EXE 和两个全新 B 盘库运行真实 WebView IPC。先配置 APMM_BUILD_REPORT、APMM_BACKGROUND_LAUNCHER、APMM_TEST_PYTHON、APMM_WORK_DIR 与 APMM_RESOURCE_INDEX_INPUTS；工作根使用新的短路径。

输入 JSON 的 schema 为 1，release 与 future 分别指定签名 ZIP 的 path、sha256、revision、sequence。cases 指定 PNG 的 path、sha256、category、entityId、sectionKey、canonical；测试派生的未来部位另标 future:true。future 使用同一程序尚未内置的新部位规则和真实 PNG，仅用于隔离验收，不对外发布。

第一库检查内置资源总量、安装正式资料、更新未来部位、匹配及导入无预览 PNG、创建预设并导出真实加密 APMod。第二库安装相同资料，解密并事务导入该包，逐项核对分类、实体、部位、canonical、PNG 摘要与实际 Vault 文件。每次更新比较 Library 字节，每阶段核对最终程序库存，两个游戏目录都是空白夹具。

结果保存为各副本 report.json 和工作根 resource-index-release-summary.json。所有实际阶段通过才返回成功；现场、空间账本和输入摘要保留。原生验收证明独立资料更新及包/预设链；用户游戏实机验收另行记录。快速裁切与查看器布局回路不属于本轮发行。
