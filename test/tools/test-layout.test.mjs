import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import path from "node:path";
import { checkTestPlacement } from "../../tools/layout-rules.mjs";

const work = process.env.APMM_WORK_DIR;
assert.ok(work, "设置源码外的 APMM_WORK_DIR 后运行目录检查测试");
const base = path.resolve(work, "layout-tests");
await mkdir(base, { recursive: true });

test("测试文件、验收脚本、夹具和内联 Rust 测试不能重新散落", async () => {
  const root = await mkdtemp(path.join(base, "scattered-"));
  const fixtures = {
    "src-ui/core/example.test.ts": "export {};",
    "src-tauri/src/example_tests.rs": "",
    "src-tauri/src/example.rs": "#[cfg(test)]\nmod tests { }",
    "tools/verify-example.mjs": "",
    "tools/example-fixture.mjs": "",
    "workshop-service/tests/test_example.py": "",
  };
  for (const [file, text] of Object.entries(fixtures)) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), text);
  }
  assert.equal(checkTestPlacement(root).length, 6);
});

test("集中目录和生产接线合法，独立插件及 vendor 不由宿主扫描", async () => {
  const root = await mkdtemp(path.join(base, "centralized-"));
  const fixtures = {
    "test/frontend/example.test.ts": "",
    "test/rust/example/tests.rs": "",
    "src-tauri/src/example.rs": '#[cfg(test)]\n#[path = "../../test/rust/example/tests.rs"]\nmod tests;',
    "src-ui/core/example.ts": "export {};",
    "vendor/wry/src/example_tests.rs": "",
    "plugins-external/tests/test_example.py": "",
    "tools/layout-rules.mjs": "export {};",
  };
  for (const [file, text] of Object.entries(fixtures)) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), text);
  }
  assert.deepEqual(checkTestPlacement(root), []);
});
