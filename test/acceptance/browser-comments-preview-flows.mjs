// 批注流程的补充浏览器验收，使用产品自带模拟而非覆写服务或注入成功状态。
import assert from "node:assert/strict";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export async function verifyRemainingPreviewFlows({
  page,
  nav,
  dialog,
  call,
  checks,
  output,
}) {
  async function task(kind, action, expected = "completed") {
    const previous = new Set((await call("tasks_list")).map((row) => row.id));
    await action();
    for (let index = 0; index < 150; index++) {
      const row = (await call("tasks_list")).find(
        (item) => item.kind === kind && !previous.has(item.id),
      );
      if (row && !["queued", "running"].includes(row.status)) {
        assert.equal(row.status, expected, JSON.stringify(row));
        return row;
      }
      await delay(100);
    }
    throw Error(`${kind} 未达到预期终态`);
  }
  async function pick(label) {
    const picker = page.locator(".preview-file-dialog");
    await picker.getByLabel(label, { exact: false }).check();
    await picker.getByRole("button", { name: "选择示例", exact: true }).click();
  }
  await nav("总览").click();
  const version = page.getByRole("button", {
    name: "APX 版本与安装状态",
    exact: true,
  });
  await version.getByText("v1.0.0", { exact: true }).waitFor();
  assert.match(
    await version.locator(".version-state").innerText(),
    /未安装.*Steam 国服/,
  );
  await version.click();
  const patchVersion = page
    .locator(".apx-page .stat")
    .filter({ has: page.getByRole("heading", { name: "远端补丁版本" }) });
  await patchVersion.getByText("v1.0.0", { exact: true }).waitFor();
  assert.match(
    await patchVersion.locator("small").innerText(),
    /清单生成 2026-11-26/,
  );
  await nav("插件市场").click();
  const assets = page.getByRole("region", {
    name: "资源处理插件",
    exact: true,
  });
  const preview = page.getByRole("region", {
    name: "界面预览插件",
    exact: true,
  });
  await task("aux-install", async () => {
    await assets.getByRole("button", { name: "本地 ZIP", exact: true }).click();
    await pick("资产工具 0.1.0");
  });
  assert.equal((await call("auxiliary_status")).version, "0.1.0");
  assert.equal(
    await assets.getByRole("button", { name: "检查更新", exact: true }).count(),
    0,
  );
  assert.equal(
    await assets
      .getByRole("button", { name: "下载并更新", exact: true })
      .count(),
    0,
  );
  await task("aux-install", async () => {
    await assets.getByRole("button", { name: "本地 ZIP", exact: true }).click();
    await pick("资产工具 0.2.0");
  });
  assert.equal((await call("auxiliary_status")).version, "0.2.0");
  await assets.getByRole("button", { name: "卸载工具", exact: true }).click();
  await dialog().getByRole("button", { name: "确认卸载", exact: true }).click();
  assert.equal((await call("auxiliary_status")).installed, false);
  await task("ui-preview-install", async () => {
    await preview
      .getByRole("button", { name: "安装本地 ZIP", exact: true })
      .click();
    await pick("游戏 UI 预览 1.0.0");
  });
  assert.equal((await call("ui_preview_status")).version, "1.0.0");
  assert.equal(
    await preview
      .getByRole("button", { name: "检查更新", exact: true })
      .count(),
    0,
  );
  await task("ui-preview-install", async () => {
    await preview
      .getByRole("button", { name: "选择更新包", exact: true })
      .click();
    await pick("游戏 UI 预览 1.1.0");
  });
  await preview.getByRole("button", { name: "卸载插件", exact: true }).click();
  await dialog().getByRole("button", { name: "确认卸载", exact: true }).click();
  assert.equal((await call("ui_preview_status")).installed, false);
  await page.getByRole("button", { name: "导入插件清单", exact: true }).click();
  await pick("预览笔记插件 1.0.0");
  await nav("预览笔记").click();
  await page.getByText("这是可批注的插件示例页面。", { exact: true }).waitFor();
  await nav("插件市场").click();
  await page.getByRole("button", { name: "导入插件清单", exact: true }).click();
  await pick("预览笔记插件 1.1.0");
  assert.deepEqual(
    (await call("extension_list")).map((row) => row.version),
    ["1.1.0"],
  );
  await page.screenshot({ path: path.join(output, "market-interactive.png") });
  await page.getByRole("button", { name: "卸载插件", exact: true }).click();
  await dialog().getByRole("button", { name: "确认卸载", exact: true }).click();
  assert.equal((await call("extension_list")).length, 0);
  checks.push(
    "插件市场自带模拟：两种官方插件本地 ZIP 安装/更新/卸载，示例清单安装/升级和侧栏页面",
  );

  await nav("APX").click();
  await task("apx-install", async () => {
    await page.getByRole("button", { name: "安装补丁", exact: true }).click();
    await dialog()
      .getByRole("button", { name: "确认安装", exact: true })
      .click();
  });
  assert.equal(
    (await call("plugin_status", { platform: "CN_STEAM" })).localPluginVersion,
    "1.0.0",
  );
  await nav("总览").click();
  await page.getByRole("button", { name: "管理 Mod", exact: true }).waitFor();
  assert.equal(
    await page
      .getByRole("button", { name: "安装 APX 插件", exact: true })
      .count(),
    0,
  );
  await page.setViewportSize({ width: 1100, height: 650 });
  assert.equal(
    await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    ),
    false,
    "APX已安装总览在1100×650桌面窗口不得横向溢出",
  );
  await page.screenshot({
    path: path.join(output, "apx-overview-installed-1100x650.png"),
  });
  await page.setViewportSize({ width: 1380, height: 960 });
  await nav("APX").click();
  await page.getByRole("button", { name: "检查更新", exact: true }).click();
  await page.getByText("待更新", { exact: true }).first().waitFor();
  for (let attempt = 0; attempt < 2; attempt++) {
    await task("apx-export", async () => {
      await page.getByRole("button", { name: "导出补丁", exact: true }).click();
      await page
        .locator(".preview-file-dialog")
        .getByRole("button", { name: "模拟保存", exact: true })
        .click();
    });
  }
  assert.equal(
    (await call("plugin_status", { platform: "CN_STEAM" })).cacheVersion,
    "1.1.0",
  );
  await task("apx-restore", async () => {
    await page.getByRole("button", { name: "还原补丁", exact: true }).click();
    await dialog()
      .getByRole("button", { name: "确认还原", exact: true })
      .click();
  });
  assert.equal(
    (await call("plugin_status", { platform: "CN_STEAM" })).localPluginVersion,
    null,
  );
  await task(
    "apx-install",
    async () => {
      await page.getByRole("button", { name: "安装补丁", exact: true }).click();
      await dialog()
        .getByRole("button", { name: "确认安装", exact: true })
        .click();
      await page
        .locator(".apx-page .section-heading")
        .getByRole("button", { name: "取消", exact: true })
        .click();
    },
    "cancelled",
  );
  assert.equal(
    (await call("plugin_status", { platform: "CN_STEAM" })).localPluginVersion,
    null,
  );
  await page.screenshot({ path: path.join(output, "apx-interactive.png") });
  checks.push(
    "APX自带模拟：安装、发现新版、缓存、导出、还原和运行中取消不改变收据",
  );

  await nav("创意工坊").click();
  await page
    .getByRole("button", { name: "示例作品 · 未获取", exact: true })
    .click();
  await dialog().getByText("示例内容", { exact: true }).first().waitFor();
  await dialog()
    .getByRole("button", { name: /放大示例作品/ })
    .first()
    .click();
  await dialog().locator("img").waitFor();
  await dialog().getByRole("button", { name: "关闭", exact: true }).click();
  await dialog().getByRole("button", { name: "下载安装", exact: true }).click();
  await task("workshop-install", () =>
    dialog().getByRole("button", { name: "加入本地库", exact: true }).click(),
  );
  const listing = await call("workshop_list");
  assert.equal(listing.works[0].installedVersion, "1.1.0");
  await page
    .getByRole("button", { name: "示例作品 · 未获取", exact: true })
    .click();
  await dialog().getByRole("button", { name: "移除作品", exact: true }).click();
  await task("workshop-uninstall", () =>
    dialog().getByRole("button", { name: "确认移除作品", exact: true }).click(),
  );
  assert.equal((await call("workshop_list")).works[0].installedVersion, null);
  await page.getByRole("button", { name: "封面网格", exact: true }).click();
  await page.screenshot({
    path: path.join(output, "workshop-interactive.png"),
  });
  checks.push(
    "工坊默认示例：卡片、详情、多层资料与图片放大、获取和移除及视图切换",
  );
}
