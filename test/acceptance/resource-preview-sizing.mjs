/** 从米米原皮资源行进入预览，在同一已打开的弹窗内改变窗口尺寸，并测量原图等比绘制后的尺寸。 */
import assert from "node:assert/strict";
import path from "node:path";

const viewports = [
  [1362, 881],
  [1920, 1055],
  [2560, 1440],
  [800, 600],
];

function measureComparison(dialog) {
  const bounds = (element) => {
    const rect = element.getBoundingClientRect();
    return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
  };
  return {
    viewport: [innerWidth, innerHeight],
    dialog: bounds(dialog),
    images: [...dialog.querySelectorAll(".pan-zoom-image")].map((stage) => {
      const image = stage.querySelector("img");
      const box = bounds(image);
      const ratio = Math.min(
        box.width / image.naturalWidth,
        box.height / image.naturalHeight,
      );
      return {
        stage: bounds(stage),
        canvas: bounds(stage.querySelector(".pan-zoom-content")),
        box,
        objectFit: getComputedStyle(image).objectFit,
        natural: [image.naturalWidth, image.naturalHeight],
        painted: [image.naturalWidth * ratio, image.naturalHeight * ratio],
      };
    }),
  };
}

/** 保留原始尺寸、窗口与图片证据；基线模式仅记录旧版布局，交互断言仍执行。 */
export async function verifyResourcePreview({
  page,
  resize,
  output,
  result,
  baseline,
  canonical,
  candidate,
  tiny,
}) {
  const row = page.locator('[id="part-busts/' + canonical + '"]');
  await page.locator('.nav-item[title="角色"]').click();
  await page.locator('[data-resource-view-key="108"] .resource-open').click();
  await row.waitFor();
  const cases = [
    ["comparison", "比较 " + candidate, 2],
    ["single", "放大原版 " + canonical, 1],
    ["small-candidate", "比较 " + tiny, 2],
  ];
  for (const [name, action, count] of cases) {
    const trigger = row.getByRole("button", { name: action, exact: true });
    await trigger.click();
    const dialog = page.getByRole("dialog");
    await dialog.locator(".comparison").waitFor();
    await page.waitForFunction((count) => {
      const images = [
        ...document.querySelectorAll(".comparison .pan-zoom-content img"),
      ];
      return (
        images.length === count &&
        images.every((image) => image.complete && image.naturalWidth)
      );
    }, count);
    const records = (result[name] = []);
    for (const [width, height] of viewports) {
      const native = await resize(width, height);
      await page.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          ),
      );
      const measured = await dialog.evaluate(measureComparison);
      assert.deepEqual(measured.viewport, [width, height]);
      assert.equal(measured.images.length, count);
      assert.ok(
        measured.images.every((image) => image.objectFit === "contain"),
      );
      records.push({ ...measured, native });
      if (
        name === "comparison" ||
        (name === "small-candidate" && width === 1920)
      )
        await page.screenshot({
          path: path.join(output, name + "-" + width + ".png"),
        });
    }
    const stage = dialog.locator(".pan-zoom-image").last();
    const bounds = await stage.boundingBox();
    const x = bounds.x + bounds.width / 2,
      y = bounds.y + bounds.height / 2;
    const matrix = () =>
      stage.locator(".pan-zoom-content").evaluate((element) => {
        const m = new DOMMatrix(getComputedStyle(element).transform);
        return { scale: m.a, x: m.e, y: m.f };
      });
    await page.mouse.move(x, y);
    await page.mouse.wheel(0, -150);
    await stage
      .locator(".pan-zoom-scale")
      .filter({ hasNotText: "100%" })
      .waitFor();
    const zoom = await matrix();
    assert.ok(zoom.scale > 1);
    await page.mouse.down();
    await page.mouse.move(x + 45, y + 35, { steps: 4 });
    await page.mouse.up();
    const drag = await matrix();
    assert.ok(
      Math.abs(drag.x - zoom.x - 45) < 2 && Math.abs(drag.y - zoom.y - 35) < 2,
    );
    await page.mouse.dblclick(x, y);
    await stage
      .locator(".pan-zoom-scale")
      .filter({ hasText: /^100%$/ })
      .waitFor();
    assert.deepEqual(await matrix(), { scale: 1, x: 0, y: 0 });
    for (const [key, label] of [
      ["checker", "棋盘"],
      ["light", "浅色"],
      ["dark", "深色"],
      ["glass", "磨砂"],
    ]) {
      const button = stage.getByRole("button", {
        name: label + "背景",
        exact: true,
      });
      await button.click();
      assert.equal(await button.getAttribute("aria-pressed"), "true");
      assert.equal(
        await stage.evaluate(
          (el, key) => el.classList.contains("preview-surface-" + key),
          key,
        ),
        true,
      );
    }
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached" });
    result.interactions[name] = {
      zoom,
      drag,
      reset: true,
      backgrounds: 4,
      escape: true,
    };
  }
  assert.deepEqual(result["small-candidate"][0].images[1].natural, [64, 32]);
  if (baseline) return;
  for (const [name] of cases) {
    const records = result[name];
    for (const row of records) {
      const [width, height] = row.viewport;
      assert.ok(
        row.dialog.width >= width * 0.9 && row.dialog.height >= height * 0.85,
        name,
      );
      assert.ok(
        row.dialog.x >= 0 &&
          row.dialog.y >= 0 &&
          row.dialog.x + row.dialog.width <= width + 1 &&
          row.dialog.y + row.dialog.height <= height + 1,
        name,
      );
      for (const image of row.images) {
        const [w, h] = image.painted;
        if (name === "single")
          assert.ok(
            image.stage.width >= row.dialog.width * 0.9,
            "单图应使用整行宽度",
          );
        assert.ok(
          w <= image.canvas.width + 1 && h <= image.canvas.height + 1,
          "图片必须完整可见",
        );
        assert.ok(
          Math.abs(w - image.canvas.width) <= 1 ||
            Math.abs(h - image.canvas.height) <= 1,
          "一边应贴合预览区",
        );
      }
    }
    for (let step = 1; step < 3; step++)
      records[step].images.forEach((image, index) => {
        assert.ok(
          image.painted[0] > records[step - 1].images[index].painted[0] &&
            image.painted[1] > records[step - 1].images[index].painted[1],
          "同一预览的每张图应随窗口增大",
        );
      });
  }
}
