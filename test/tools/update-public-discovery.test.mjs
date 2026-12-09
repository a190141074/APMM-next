// Modified by OpenAI - 2026-12-09
// 公开更新验收使用内存 IPC 和 B 盘小型夹具，不访问网络或启动原生程序。
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import * as acceptance from "../acceptance/verify-update-app.mjs";

function fixture(overrides = {}) {
  const appDir = path.join(
    process.env.APMM_WORK_DIR || "B:/APMM-next-work",
    "update-public-tool-tests",
    randomUUID(),
    "app",
  );
  const downloaded = path.join(appDir, "data/cache/downloads/fixture.verified");
  mkdirSync(path.dirname(downloaded), { recursive: true });
  mkdirSync(path.join(appDir, "data/updates"), { recursive: true });
  const content = Buffer.from("real downloaded bytes");
  writeFileSync(downloaded, content);
  const build = {
    version: "0.4.25",
    bytes: content.length,
    sha256: createHash("sha256").update(content).digest("hex"),
  };
  const calls = [],
    evidence = [];
  const receipt = {
    version: build.version,
    path: downloaded,
    bytes: build.bytes,
    sha256: build.sha256,
    kind: "portable",
    ...overrides.receipt,
  };
  const call = async (name, args) => {
    calls.push({ name, args });
    if (name === "update_check")
      return {
        available: true,
        currentVersion: "0.4.11",
        latestVersion: "0.4.25",
        ...overrides.check,
      };
    if (name === "task_execute") return "download-task";
    if (name === "tasks_list")
      return [
        {
          id: "download-task",
          status: "completed",
          result: receipt.path,
          ...overrides.task,
        },
      ];
    if (name === "update_download_status") {
      writeFileSync(
        path.join(appDir, "data/updates/download-receipt.json"),
        JSON.stringify(receipt),
      );
      return receipt;
    }
    throw Error("unexpected IPC: " + name);
  };
  return {
    appDir,
    build,
    calls,
    evidence,
    receipt,
    options: {
      appDir,
      build,
      expectedVersion: build.version,
      currentVersion: "0.4.11",
      call,
      record: (patch) => evidence.push(patch),
      sleep: async () => {},
    },
  };
}

test("真实检查仍是旧版本时记录发现事实，并在下载前失败", async () => {
  const f = fixture({ check: { available: false, latestVersion: "0.4.11" } });
  await assert.rejects(
    () => acceptance.discoverPublicUpdate(f.options),
    /0\.4\.25/,
  );
  assert.deepEqual(
    f.calls.map((c) => c.name),
    ["update_check"],
  );
  assert.equal(
    f.evidence.find((value) => value.publicCheck)?.publicCheck.latestVersion,
    "0.4.11",
  );
});

test("按检查、真实下载任务、真实收据顺序校验后返回下载路径", async () => {
  const f = fixture();
  const receipt = await acceptance.discoverPublicUpdate(f.options);
  assert.equal(receipt.path, f.receipt.path);
  assert.deepEqual(
    f.calls.map((c) => c.name),
    ["update_check", "task_execute", "tasks_list", "update_download_status"],
  );
  assert.equal(f.calls[1].args.kind, "update-download");
  assert.equal(f.calls[1].args.args.version, "0.4.25");
});

test("下载取消不能读取收据或进入安装", async () => {
  const f = fixture({ task: { status: "cancelled", message: "用户已取消" } });
  await assert.rejects(
    () => acceptance.discoverPublicUpdate(f.options),
    /completed|取消/,
  );
  assert.equal(
    f.calls.some((c) => c.name === "update_download_status"),
    false,
  );
});

test("公开发现模式拒绝预先伪造下载收据", async () => {
  const f = fixture();
  writeFileSync(
    path.join(f.appDir, "data/updates/download-receipt.json"),
    JSON.stringify(f.receipt),
  );
  await assert.rejects(
    () => acceptance.discoverPublicUpdate(f.options),
    /预填|收据/,
  );
  assert.equal(f.calls.length, 0);
});

test("下载摘要不符时失败，不能把远端错误载荷交给安装", async () => {
  const f = fixture({ receipt: { sha256: "0".repeat(64) } });
  await assert.rejects(
    () => acceptance.discoverPublicUpdate(f.options),
    /SHA|sha256|摘要/,
  );
});

test("下载路径越出本次隔离数据目录时失败", async () => {
  const f = fixture({ receipt: { path: "C:/outside/user-package.zip" } });
  await assert.rejects(
    () => acceptance.discoverPublicUpdate(f.options),
    /路径|隔离/,
  );
});
