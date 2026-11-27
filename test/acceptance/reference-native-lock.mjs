/** 只持有本轮B盘夹具的Windows读取句柄；释放由本次子进程stdin负责，不终止其他程序。 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { inside } from "./reference-native-helpers.mjs";

const source = `import ctypes as c, ctypes.wintypes as w, json, pathlib, sys
k = c.WinDLL('kernel32', use_last_error=True)
k.CreateFileW.argtypes = [w.LPCWSTR, w.DWORD, w.DWORD, c.c_void_p, w.DWORD, w.DWORD, w.HANDLE]
k.CreateFileW.restype = w.HANDLE
k.CloseHandle.argtypes = [w.HANDLE]
target = pathlib.Path(sys.argv[1]).resolve(strict=True)
allowed = pathlib.Path('B:/APMM-next-work').resolve(strict=True)
assert target.is_relative_to(allowed) and target.is_file()
share = 1 if sys.argv[2] == 'readable' else 0
handle = k.CreateFileW(str(target), 0x80000000, share, None, 3, 0x80, None)
if handle == c.c_void_p(-1).value:
    raise c.WinError(c.get_last_error())
try:
    print(json.dumps({'locked': str(target), 'shareMode': share}), flush=True)
    sys.stdin.readline()
finally:
    k.CloseHandle(handle)
`;
export async function lockFile(file, root, readable = false) {
  inside(file, root);
  const child = spawn(
    process.env.APMM_TEST_PYTHON,
    [
      "-X",
      "utf8",
      "-B",
      "-c",
      source,
      file,
      readable ? "readable" : "exclusive",
    ],
    {
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env, TEMP: root, TMP: root },
    },
  );
  let diagnostic = "";
  child.stderr.on("data", (data) => (diagnostic += data));
  const exited = new Promise((resolve) =>
    child.once("exit", (code, signal) => resolve({ code, signal })),
  );
  const ready = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      child.stdin.end();
      reject(Error("文件锁子进程就绪超时"));
    }, 10000);
    child.once("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });
    child.once("exit", (code) => {
      clearTimeout(timeout);
      reject(Error("文件锁子进程提前退出：" + code + " " + diagnostic));
    });
    let stdout = "";
    child.stdout.on("data", (data) => {
      stdout += data;
      if (!stdout.includes("\n")) return;
      clearTimeout(timeout);
      try {
        resolve(JSON.parse(stdout.split("\n")[0]));
      } catch (error) {
        child.stdin.end();
        reject(error);
      }
    });
  });
  return {
    child,
    ready,
    async release() {
      child.stdin.end("release\n");
      const result = await exited;
      assert.equal(result.code, 0, diagnostic);
    },
  };
}
