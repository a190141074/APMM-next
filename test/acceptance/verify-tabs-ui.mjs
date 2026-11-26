// 使用真实共享组件和主应用样式顺序核对标签状态，不复制组件实现或选择逻辑。
import assert from "node:assert/strict";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { chromium } from "playwright";
const output = path.join(
  process.env.APMM_TABS_WORK || "B:/APMM-next-work/tabs-ui",
  String(Date.now()),
);
mkdirSync(output, { recursive: true });
const executablePath = [
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
].find(existsSync);
const context = await chromium.launchPersistentContext(
  path.join(output, "profile"),
  { executablePath, headless: true },
);
const page = await context.newPage();
const evidence = [];
try {
  await page.goto(process.env.APMM_UI_URL || "http://127.0.0.1:1468/");
  await page.locator(".main-content").waitFor();
  await page.evaluate(async () => {
    const { default: React } = await import(
      "/node_modules/.vite/deps/react.js"
    );
    const {
      default: { createRoot },
    } = await import("/node_modules/.vite/deps/react-dom_client.js");
    const { SegmentedTabs } = await import("/src-ui/shared/SegmentedTabs.tsx");
    const host = document.createElement("div");
    host.id = "tabs-verification";
    Object.assign(host.style, {
      position: "fixed",
      inset: "0",
      zIndex: "99999",
      background: "var(--bg)",
      padding: "30px",
    });
    document.body.append(host);
    function Fixture() {
      const [value, setValue] = React.useState("one");
      return React.createElement(
        React.Fragment,
        null,
        ...["settings", "author", "market", "platform"].map((label) =>
          React.createElement(SegmentedTabs, {
            key: label,
            label,
            value,
            onChange: setValue,
            variant: label === "platform" ? "segmented" : "underline",
            options: ["one", "two", "three"].map((value) => ({
              value,
              label: value,
            })),
          }),
        ),
      );
    }
    createRoot(host).render(React.createElement(Fixture));
  });
  await page.getByRole("tablist", { name: "settings", exact: true }).waitFor();
  for (const [name, surface, text, accent] of [
    ["light", "#e9edf3", "#18202c", "#4264d9"],
    ["dark", "#202938", "#f0f3f8", "#90a8ff"],
    ["custom", "#29382f", "#f0f8f2", "#e36aa5"],
  ]) {
    await page.mouse.move(0, 0);
    await page.evaluate(
      ({ surface, text, accent }) => {
        for (const [key, value] of Object.entries({
          "--surface-alt": surface,
          "--surface": surface,
          "--text": text,
          "--accent": accent,
        }))
          document.documentElement.style.setProperty(key, value);
      },
      { surface, text, accent },
    );
    await page.waitForTimeout(160);
    const colors = await page
      .locator("#tabs-verification [role=tab]")
      .evaluateAll((tabs) =>
        tabs.map((tab) => ({
          selected: tab.getAttribute("aria-selected") === "true",
          background: getComputedStyle(tab).backgroundColor,
        })),
      );
    assert.equal(
      new Set(
        colors.filter((tab) => !tab.selected).map((tab) => tab.background),
      ).size,
      1,
    );
    assert.ok(
      colors.every(
        (tab) =>
          !tab.selected ||
          tab.background !== colors.find((row) => !row.selected).background,
      ),
    );
    const hovered = [];
    for (const label of ["settings", "author", "market", "platform"]) {
      const tab = page
        .getByRole("tablist", { name: label, exact: true })
        .getByRole("tab", { name: "two", exact: true });
      await tab.hover();
      await page.waitForTimeout(160);
      hovered.push(
        await tab.evaluate((el) => getComputedStyle(el).backgroundColor),
      );
    }
    assert.equal(new Set(hovered).size, 1);
    evidence.push({ name, colors, hover: hovered[0] });
  }
  const settings = page.getByRole("tablist", { name: "settings", exact: true });
  await settings.getByRole("tab", { name: "one", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  assert.equal(
    await settings
      .getByRole("tab", { name: "one", exact: true })
      .getAttribute("aria-selected"),
    "true",
  );
  assert.equal(
    await settings
      .getByRole("tab", { name: "two", exact: true })
      .evaluate(
        (el) =>
          el === document.activeElement &&
          getComputedStyle(el).outlineStyle !== "none",
      ),
    true,
  );
  await page.keyboard.press("Enter");
  assert.equal(
    await settings
      .getByRole("tab", { name: "two", exact: true })
      .getAttribute("aria-selected"),
    "true",
  );
  evidence.push({
    keyboard: "ArrowRight focuses without activation; Enter activates",
  });
  writeFileSync(
    path.join(output, "result.json"),
    JSON.stringify({ passed: true, evidence }, null, 2),
  );
  console.log(JSON.stringify({ passed: true, output }));
} finally {
  await context.close();
}
