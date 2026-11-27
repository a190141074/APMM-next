/** 真实存储子进程硬退出后，由本轮发行app启动恢复资源事务，并以第二次启动验证幂等。 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  NativeRun,
  fileHash,
  rustChild,
  tree,
} from "./reference-native-helpers.mjs";

/** 首次UI迁移会经settings_set保存外观与完整库，必须观察该真实写入后再建立字节基线。 */
async function initializedLibrary(run) {
  for (let attempt = 0; attempt < 150; attempt++) {
    try {
      const library = run.library();
      if (library.settings.appearance) return library;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    await delay(100);
  }
  assert.fail("真实启动的外观初始化未完成，不能采集库字节基线");
}

for (const phase of [
  "library-prepared",
  "before-commit-marker",
  "after-commit",
]) {
  const run = new NativeRun("reference-journal-native-" + phase, false);
  let failure;
  try {
    const game = path.join(run.appDir, "modimg");
    mkdirSync(run.data, { recursive: true });
    mkdirSync(game);
    writeFileSync(path.join(game, "cursor_up.png"), "old up");
    writeFileSync(path.join(game, "cursor_up.webp.disabled"), "old alternate");
    writeFileSync(path.join(game, "cursor_down.png.disabled"), "old down");
    writeFileSync(path.join(run.appDir, "source.png"), "new payload");
    const schema = /CURRENT_SCHEMA:\s*u32\s*=\s*(\d+)/.exec(
      readFileSync("src-tauri/src/library.rs", "utf8"),
    );
    assert.ok(schema, "从当前源码读取有效schema，不用旧报告值");
    writeFileSync(
      run.libraryPath,
      JSON.stringify({
        version: Number(schema[1]),
        settings: {
          modimgPath: game,
          assetRoot: "storage-commit-before",
          monitorDirectories: false,
          updateAutoCheck: false,
          previewDownloadPrompt: false,
        },
        heroes: {},
        monsters: {},
      }),
    );
    writeFileSync(path.join(run.data, "migration.json"), "{}");
    const uninitializedGame = tree(game);
    await run.start("initialize-fixture");
    await initializedLibrary(run);
    await run.stop();
    assert.deepEqual(
      tree(game),
      uninitializedGame,
      "正常初始化不能改变游戏夹具",
    );
    const beforeGame = tree(game),
      beforeLibrary = fileHash(run.libraryPath);
    run.save("initialized-baseline.json", {
      library: run.library(),
      librarySha256: beforeLibrary,
      game: beforeGame,
    });
    rustChild(
      run,
      "resource_journal::tests::actual_storage_commit_child",
      {
        APMM_RESOURCE_STORAGE_CHILD: run.appDir,
        APMM_RESOURCE_HARD_EXIT: phase,
      },
      91,
    );
    const pending = path.join(run.data, "resource-transactions", "pending");
    assert.ok(
      existsSync(path.join(pending, "plan.json")),
      "必须保留真实journal",
    );
    run.save("hard-exit-state.json", {
      phase,
      game: tree(game),
      journal: tree(pending),
      library: tree(run.data)["library.json"],
    });
    const committed = phase !== "library-prepared";
    await run.start("release-startup-1");
    await initializedLibrary(run);
    assert.equal(
      run.library().settings.assetRoot,
      committed ? "storage-commit-after" : "storage-commit-before",
    );
    if (!committed) {
      assert.deepEqual(tree(game), beforeGame);
      assert.equal(fileHash(run.libraryPath), beforeLibrary);
    } else {
      assert.equal(
        readFileSync(path.join(game, "cursor_up.png"), "utf8"),
        "new payload",
      );
      assert.ok(!existsSync(path.join(game, "cursor_up.webp.disabled")));
      assert.ok(!existsSync(path.join(game, "cursor_down.png.disabled")));
    }
    assert.ok(!existsSync(pending), "启动恢复必须收敛pending");
    assert.ok(!existsSync(path.join(game, ".apmm-resource-transaction")));
    const recovered = {
      game: tree(game),
      library: fileHash(run.libraryPath),
      journal: tree(path.join(run.data, "resource-transactions")),
    };
    await run.runtime.page.screenshot({
      path: path.join(run.output, "recovered.png"),
    });
    await run.stop();
    await run.start("release-startup-2");
    assert.deepEqual(tree(game), recovered.game);
    assert.equal(fileHash(run.libraryPath), recovered.library);
    assert.deepEqual(
      tree(path.join(run.data, "resource-transactions")),
      recovered.journal,
    );
    run.evidence = {
      phase,
      childExit: 91,
      scope: "真实test-child硬退出 + release启动恢复，未注入发行进程崩溃",
      recovered,
    };
    run.checks.push(
      committed
        ? "真实storage库发布后启动仅收尾，旧游戏变体移除，第二次启动不重应用"
        : "真实storage库发布前启动回滚库和所有游戏旧件，第二次启动幂等",
    );
  } catch (error) {
    failure = error;
  }
  await run.finish(failure);
  if (failure) break;
}
