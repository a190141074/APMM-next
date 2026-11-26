// 独立编译实际使用的 Wry 脚本适配模块，并通过 Node VM 验证脚本执行范围。
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '../..');
const work = process.env.APMM_WORK_DIR || 'B:/APMM-next-work';
const base = path.join(work, 'wry-frame-scope');
mkdirSync(base, { recursive: true });
const output = mkdtempSync(path.join(base, 'test-'));
const source = path.join(output, 'frame_scope.rs');
const binary = path.join(output, 'frame-scope-tests.exe');
const helper = path.join(root, 'vendor/wry/src/webview2/initialization_script.rs').split(path.sep).join('/');
writeFileSync(source, '#[path = ' + JSON.stringify(helper) + '] mod initialization_script;' + String.fromCharCode(10));
const rust = process.env.APMM_RUST_BIN || 'B:/Rust/rustup/toolchains/stable-x86_64-pc-windows-msvc/bin';
const vs = process.env.APMM_VSDEV || 'B:/VS/BuildTools/Common7/Tools/VsDevCmd.bat';
const env = { ...process.env, APMM_TEST_NODE: process.execPath, TEMP: output, TMP: output };
const compiler = spawnSync('cmd.exe', [
  '/d', '/s', '/c',
  'call "' + vs + '" -arch=x64 -host_arch=x64 >nul && "' + path.join(rust, 'rustc.exe') + '" --edition=2021 --test "' + source + '" -o "' + binary + '"',
], { cwd: root, env, stdio: 'inherit', windowsVerbatimArguments: true });
if (compiler.status !== 0) process.exit(compiler.status ?? 1);
const result = spawnSync(binary, ['--nocapture'], { cwd: root, env, stdio: 'inherit' });
console.log('Wry frame-scope evidence: ' + output);
process.exit(result.status ?? 1);
