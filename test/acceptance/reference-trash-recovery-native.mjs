/** 真实remove_at中断经发行启动恢复，再由实际设置界面恢复与重试收尾，凭据不手造。 */
import assert from "node:assert/strict";
import { existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import {
  NativeRun,
  fileHash,
  inside,
  json,
  resource,
  rustChild,
  tree,
} from "./reference-native-helpers.mjs";
import { lockFile } from "./reference-native-lock.mjs";

for (const phase of ["before-library", "after-library"]) {
  const run = new NativeRun("reference-trash-recovery-native-" + phase);
  let failure, lock;
  try {
    const initial = run.library(),
      selected = resource(initial).files[127];
    selected.info = {
      note: "真实中断恢复资料",
      provenance: { author: "fixture-only" },
    };
    writeFileSync(run.libraryPath, JSON.stringify(initial));
    const game = tree(run.fixture.game),
      original = path.join(run.data, "vault", selected.relPath);
    rustChild(
      run,
      "candidate_trash::tests::native_fixture_tests::export_remove_for_release_startup",
      {
        APMM_TRASH_CHILD_APP: run.appDir,
        APMM_TRASH_CHILD_HASH: selected.hash,
        APMM_TRASH_CHILD_PHASE: phase,
      },
      93,
    );
    const recycle = path.join(run.data, "recycle-bin"),
      all = tree(recycle);
    const intentPath = Object.keys(all).find((name) =>
      name.endsWith("/intent.json"),
    );
    assert.ok(intentPath);
    const intent = json(path.join(recycle, intentPath));
    const statePath = path.join(recycle, intent.id, "state.json");
    assert.equal(json(statePath).status, "quarantined");
    assert.ok(!existsSync(original));
    const quarantine = inside(
      path.join(
        path.dirname(original),
        ".apmm-trash-" + intent.id + ".payload",
      ),
      run.output,
    );
    assert.equal(fileHash(quarantine), selected.hash);
    run.save("pre-release-startup.json", {
      phase,
      intent,
      state: json(statePath),
      recycle: all,
    });
    await run.start("release-recovery");
    const call = (...args) => run.runtime.call(...args);
    let record = (await call("candidate_trash_list")).find(
      (value) => value.id === intent.id,
    );
    if (phase === "before-library") {
      assert.equal(record.status, "aborted");
      assert.equal(record.canRestore, false);
      assert.equal(fileHash(original), selected.hash);
      assert.ok(!existsSync(quarantine));
      assert.equal(
        resource(run.library()).files.filter(
          (file) => file.hash === selected.hash,
        ).length,
        1,
      );
      run.checks.push(
        "真实remove_at库提交前exit93后，发行启动从quarantined自动回滚为aborted，原候选和载荷恢复",
      );
    } else {
      assert.equal(record.status, "cleanup-pending");
      assert.ok(record.canRestore && record.canRetryCleanup);
      assert.ok(
        !resource(run.library()).files.some(
          (file) => file.hash === selected.hash,
        ),
      );
      lock = await lockFile(quarantine, run.output, true);
      await run.runtime.page.locator('.nav-item[title="设置"]').click();
      await run.runtime.page
        .getByRole("tab", { name: "安全与维护", exact: true })
        .click();
      const panel = run.runtime.page.locator(
        'section[aria-labelledby="candidate-trash-title"]',
      );
      const row = panel
        .getByRole("article")
        .filter({ hasText: record.originalPath });
      await row.waitFor({ state: "visible" });
      assert.equal(await row.count(), 1, "真实 IPC 路径必须唯一定位回收记录");
      const details = row.locator("details");
      const retry = row.getByRole("button", { name: "重试收尾", exact: true });
      const restore = row.getByRole("button", {
        name: "恢复 " + selected.sourceName,
        exact: true,
      });
      await details.locator("summary").waitFor({ state: "visible" });
      assert.equal(await details.getAttribute("open"), null);
      await row.getByText(selected.sourceName, { exact: true }).waitFor();
      await row
        .getByText("原槽位 " + record.slot.canonical, { exact: true })
        .waitFor();
      await row
        .getByRole("status")
        .filter({ hasText: /^已移除，待收尾$/ })
        .waitFor();
      await retry.click();
      await row
        .getByRole("alert")
        .filter({ hasText: /占用|共享|32|os error|另一个程序/ })
        .waitFor();
      assert.equal(fileHash(quarantine), selected.hash);
      assert.equal(
        (await call("candidate_trash_list")).find(
          (value) => value.id === intent.id,
        ).status,
        "cleanup-pending",
      );
      assert.equal(await details.getAttribute("open"), null);
      await restore.click();
      assert.equal(await run.runtime.page.getByRole("alertdialog").count(), 0);
      await row
        .getByRole("status")
        .filter({ hasText: /^已恢复，隔离副本待收尾$/ })
        .waitFor();
      assert.equal(await details.getAttribute("open"), null);
      assert.ok(await restore.isDisabled());
      assert.ok(await retry.isEnabled());
      assert.equal(await row.getByRole("alert").count(), 0);
      record = (await call("candidate_trash_list")).find(
        (value) => value.id === intent.id,
      );
      assert.equal(record.status, "restored-pending-cleanup");
      assert.ok(record.canRetryCleanup);
      const restored = resource(run.library()).files[127],
        expected = structuredClone(intent.candidate);
      expected.fsIdentity = restored.fsIdentity;
      assert.ok(restored.fsIdentity);
      assert.deepEqual(restored, expected);
      assert.equal(fileHash(original), selected.hash);
      assert.equal(fileHash(quarantine), selected.hash);
      await lock.release();
      lock = undefined;
      await retry.click();
      // 旧状态文案也包含“已恢复”；只读核对真实终态，不能由后续重复IPC代做本次UI收尾。
      let cleanupObserved = false;
      for (let attempt = 0; attempt < 150; attempt++) {
        record = (await call("candidate_trash_list")).find(
          (value) => value.id === intent.id,
        );
        if (
          record?.status === "restored" &&
          record.canRetryCleanup === false &&
          !existsSync(quarantine)
        ) {
          cleanupObserved = true;
          break;
        }
        await delay(100);
      }
      assert.ok(
        cleanupObserved,
        JSON.stringify({ record, quarantineExists: existsSync(quarantine) }),
      );
      await row
        .getByRole("status")
        .filter({ hasText: /^已恢复$/ })
        .waitFor();
      assert.equal(await retry.count(), 0);
      assert.ok(await restore.isDisabled());
      assert.equal(await details.getAttribute("open"), null);
      run.save("ui-cleanup-confirmed.json", {
        record,
        quarantine,
        quarantineExists: false,
        observedBy: "UI点击后仅使用只读list与磁盘轮询",
      });
      await call("candidate_trash_retry_cleanup", { id: intent.id });
      await call("candidate_trash_retry_cleanup", { id: intent.id });
      await call("candidate_trash_restore", { id: intent.id });
      assert.ok(!existsSync(quarantine));
      assert.equal(
        (await call("candidate_trash_list")).find(
          (value) => value.id === intent.id,
        ).status,
        "restored",
      );
      assert.equal(
        resource(run.library()).files.filter(
          (file) => file.hash === selected.hash,
        ).length,
        1,
      );
      run.checks.push(
        "真实库提交后exit93由发行启动判为cleanup-pending；Windows锁使UI收尾失败但可在折叠行直接恢复为restored-pending-cleanup；释放后UI重试与重复IPC幂等",
      );
    }
    assert.deepEqual(tree(run.fixture.game), game);
    const stable = {
      library: fileHash(run.libraryPath),
      vault: tree(path.join(run.data, "vault")),
      recycle: tree(recycle),
      game: tree(run.fixture.game),
    };
    await run.stop();
    await run.start("release-idempotence");
    assert.deepEqual(
      {
        library: fileHash(run.libraryPath),
        vault: tree(path.join(run.data, "vault")),
        recycle: tree(recycle),
        game: tree(run.fixture.game),
      },
      stable,
    );
    run.checks.push(
      "第二次发行启动维持库、候选、回收记录与游戏事实，恢复载荷保留",
    );
    run.evidence = {
      phase,
      childExit: 93,
      id: intent.id,
      scope: "真实test-child remove_at硬退出 + release启动recover_at",
    };
  } catch (error) {
    failure = error;
  } finally {
    await lock?.release().catch((error) => {
      failure ||= error;
    });
  }
  await run.finish(failure);
  if (failure) break;
}
