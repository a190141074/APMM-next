# UI 预览离线插件构建

该工具将导入的 UI 场景数据和仓库维护的查看器打成独立插件。构建程序不绑定某台机器上的源目录；每次调用都必须明确提供 --source-root。输入根目录需要包含官方场景清单和玩家素材清单，查看器运行文件来自当前仓库的 plugins/ui-preview/viewer/。

示例（将路径替换为实际导入目录；生成目录和 ZIP 放在 B 盘）：

    node tools/ui-preview-plugin/build.mjs --source-root "<导入源码根目录>" --output "B:\APMM-next-work\ui-preview-plugin-0.1.0"
    node tools/ui-preview-plugin/package.mjs --plugin-root "B:\APMM-next-work\ui-preview-plugin-0.1.0" --output "B:\APMM-next-work\ui-preview-plugin-0.1.0.zip"

构建器校验两个来源清单的所有条目，逐字节保留场景 JSON 和来源索引，并将 PNG/字体按 SHA-256 写入唯一对象。插件自身包含查看器运行文件、五份官方及五份玩家场景、索引、素材和许可。plugin.json 列出所有静态文件，供签名和验收使用。

需要进一步压缩时，显式开启 --lossless-webp，并通过 --python 与 --pillow-site 指向 B 盘隔离环境的 Python 程序及 Pillow site。--conversion-workers 可设为 1 至 8，默认 4。转换只在解码后完整 RGBA 字节相同且 WebP 更小时采用；原有场景 JSON 和其中的 PNG 哈希不变，索引记录原哈希和编码对象哈希。输出目录旁的 .build-report.json 记录原始版本、sourceStatus、参数和逐张像素校验结果。应用运行和安装插件无需 Python/Pillow。

    node tools/ui-preview-plugin/build.mjs --source-root "<导入源码根目录>" --output "B:\APMM-next-work\ui-preview-plugin-lossless" --lossless-webp --python "<Python 程序>" --pillow-site "<B 盘 Pillow site>" --conversion-workers 4

打包器复核文件清单与每项哈希后，使用 APMM_PLUGIN_SIGNING_KEY 指定的私钥，或 B 盘 signing/asset-tool-local.pem，检查其公钥与 config/auxiliary.json 中的信任根相同，再调用仓库的 tools/archive.py 创建 ZIP。私钥不复制到插件或仓库。测试使用临时 Ed25519 密钥，不调用真实签名密钥。

定向验证：

    node --test tools/ui-preview-plugin/build.test.mjs tools/ui-preview-plugin/package.test.mjs

插件协议：ui-preview 0.1.0，应用兼容范围 >=0.4.12, <0.5.0，入口 viewer/index.html。preview-index.json 的场景资源路径保留原有逻辑名，并映射到内容寻址对象路径及 MIME 类型；查看器可独立离线打开，也可通过 nonce 校验的 iframe 消息接收应用提供的 Mod 快照和素材映射。
