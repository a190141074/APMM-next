// 修改日期：2026-11-28。防止宿主与 vendor 锁文件重新引入本轮公告中的受影响版本。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const root = path.resolve(import.meta.dirname, "../..");
const locks = [
  "src-tauri/Cargo.lock",
  "vendor/rfd/Cargo.lock",
  "vendor/wry/Cargo.lock",
  "vendor/tauri-winres/Cargo.lock",
];

function packages(file) {
  return readFileSync(path.join(root, file), "utf8")
    .split("[[package]]")
    .map((block) => ({
      name: /^name = "([^"]+)"/m.exec(block)?.[1],
      version: /^version = "([^"]+)"/m.exec(block)?.[1],
    }))
    .filter((entry) => entry.name && entry.version);
}

function atLeast(version, floor) {
  const current = version.split(".").map(Number);
  for (let index = 0; index < floor.length; index++) {
    if (current[index] !== floor[index]) return current[index] > floor[index];
  }
  return true;
}

test("zip 的全部锁定副本避开三项归档漏洞的版本范围", () => {
  let copies = 0;
  for (const file of locks) {
    for (const entry of packages(file).filter((entry) => entry.name === "zip")) {
      copies++;
      assert.ok(
        atLeast(entry.version, [9, 0, 5]),
        file + " 中 zip " + entry.version + " 仍命中 CVE-2026-115905/115906/115909",
      );
    }
  }
  assert.ok(copies > 0, "必须检查到主程序实际锁定的 zip");
});

test("bytes 的全部锁定副本包含 reserve 整数溢出修复", () => {
  let copies = 0;
  for (const file of locks) {
    for (const entry of packages(file).filter((entry) => entry.name === "bytes")) {
      copies++;
      assert.ok(
        atLeast(entry.version, [1, 11, 1]),
        file + " 中 bytes " + entry.version + " 仍命中 CVE-2026-25541",
      );
    }
  }
  assert.ok(copies > 0, "必须检查到现有 bytes 副本");
});
