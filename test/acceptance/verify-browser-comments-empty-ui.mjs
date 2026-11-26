// 在缺失本地库和空库两种入口验证可批注样例，PNG 必须经浏览器实际解码。
import { chromium } from "playwright";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import assert from "node:assert/strict";

const base = process.env.APMM_UI_URL || "http://127.0.0.1:1420/";
const output = path.join(
  process.env.APMM_COMMENTS_WORK || process.env.APMM_WORK_DIR,
  "empty-browser",
  randomUUID(),
);
mkdirSync(output, { recursive: true });
const executablePath = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
].find(existsSync);
const context = await chromium.launchPersistentContext(
  path.join(output, "profile"),
  {
    executablePath,
    headless: true,
    viewport: { width: 867, height: 796 },
  },
);
await context.addInitScript(() => {
  localStorage.setItem("apmm.welcomed", "true");
  localStorage.setItem("apmm.demo-author-mode", "true");
});
const checks = [],
  errors = [];
let passed = false;
try {
  for (const status of [404, 200]) {
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(error.message));
    await page.routeWebSocket("**/*", (socket) => socket.close());
    await page.route("**/__workspace", (route) =>
      route.fulfill({
        status,
        json:
          status === 200
            ? { resources: [], gameDir: null }
            : { error: "library missing" },
      }),
    );
    await page.goto(base);
    await page.getByRole("status").filter({ hasText: "内存示例" }).waitFor();
    const result = await page.evaluate(async () => {
      const serviceUrl = performance
        .getEntriesByType("resource")
        .map((entry) => entry.name)
        .find(
          (url) => new URL(url).pathname === "/src-ui/core/services/app.ts",
        );
      if (!serviceUrl) throw Error("页面服务未加载");
      const api = (await import(serviceUrl)).appService;
      const snapshot = await api.command("workspace_snapshot");
      const files = snapshot.resources.flatMap((resource) => resource.files);
      const images = [];
      for (const file of files) {
        const blob = await (await fetch(file.path)).blob();
        const bitmap = await createImageBitmap(blob);
        images.push({
          width: bitmap.width,
          height: bitmap.height,
          hash: file.hash,
        });
        bitmap.close();
      }
      const listing = await api.command("workshop_list");
      const plan = await api.command("workshop_preflight", {
        id: listing.works[0].work.id,
      });
      return {
        dataDir: snapshot.dataDir,
        images,
        works: listing.works.length,
        canApply: plan.canApply,
      };
    });
    assert.match(result.dataDir, /浏览器模拟.*内存示例/);
    assert.equal(result.images.length, 2);
    assert.ok(
      result.images.every((image) => image.width === 2 && image.height === 2),
    );
    assert.equal(new Set(result.images.map((image) => image.hash)).size, 2);
    assert.equal(result.works, 3);
    assert.equal(result.canApply, true);
    await page.locator(".nav-item").filter({ hasText: "投稿" }).first().click();
    await page.getByRole("button", { name: "新建作品", exact: true }).click();
    await page
      .getByRole("button", { name: "从本地库选择", exact: true })
      .click();
    const dialog = page.getByRole("dialog").last();
    assert.equal(await dialog.locator(".selection-tree-file").count(), 2);
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll(".author-library-tree img")].filter(
          (image) => image.complete && image.naturalWidth === 2,
        ).length === 2,
    );
    await dialog.screenshot({
      path: path.join(output, `empty-${status}-author.png`),
    });
    checks.push({ status, ...result, authorTreeImages: 2 });
    await page.close();
  }
  assert.deepEqual(errors, []);
  passed = true;
} finally {
  await context.close();
  writeFileSync(
    path.join(output, "report.json"),
    JSON.stringify({ passed, checks, errors, base, output }, null, 2),
  );
  console.log(JSON.stringify({ passed, output, checks, errors }));
}
