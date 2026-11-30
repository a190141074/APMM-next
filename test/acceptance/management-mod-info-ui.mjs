// 对比与紧凑信息编辑在浏览器和正式 WebView 复用相同交互验收。
import assert from "node:assert/strict";
import path from "node:path";
/** 直接在旧坐标点击并检查命中，避免自动滚动掩盖确认按钮被裁剪的问题。 */
export async function verifyCandidateDeleteConfirmation(page, dialog, output) {
  const button = (name) => dialog.getByRole("button", { name, exact: true });
  const trigger = button("删除此候选");
  const confirm = button("确认删除此候选");
  const cancel = button("取消");
  const measurements = [];
  for (const [width, height] of [
    [1362, 881],
    [720, 480],
  ]) {
    await page.setViewportSize({ width, height });
    await dialog.evaluate((el) =>
      Promise.all(el.getAnimations().map((a) => a.finished)),
    );
    const bounds = await trigger.boundingBox();
    assert.ok(bounds);
    const x = bounds.x + bounds.width / 2,
      y = bounds.y + bounds.height / 2;
    await page.mouse.dblclick(x, y);
    await confirm.waitFor({ state: "attached" });
    assert.deepEqual(await confirm.boundingBox(), bounds);
    for (const action of [confirm, cancel]) {
      const hit = await action.evaluate((el) => {
        const r = el.getBoundingClientRect();
        return [r.left + 5, r.right - 5].every((x) =>
          [r.top + 5, r.bottom - 5].every((y) =>
            el.contains(document.elementFromPoint(x, y)),
          ),
        );
      });
      assert.ok(hit, "确认和取消均应完整可点击");
    }
    assert.ok(
      await confirm.evaluate(
        (el, pt) => el.contains(document.elementFromPoint(pt.x, pt.y)),
        { x, y },
      ),
    );
    assert.ok(await confirm.evaluate((el) => el === document.activeElement));
    await page.screenshot({
      path: path.join(output, "candidate-confirm-" + width + ".png"),
    });
    measurements.push({
      width,
      height,
      trigger: bounds,
      confirm: await confirm.boundingBox(),
      cancel: await cancel.boundingBox(),
    });
    await page.keyboard.press("Escape");
    assert.ok(await trigger.evaluate((el) => el === document.activeElement));
    await page.keyboard.down("Enter");
    await page.keyboard.down("Enter");
    await page.keyboard.up("Enter");
    await confirm.waitFor({ state: "attached" });
    await page.keyboard.press("Tab");
    assert.ok(await cancel.evaluate((el) => el === document.activeElement));
    await page.keyboard.press("Enter");
    assert.ok(await trigger.evaluate((el) => el === document.activeElement));
  }
  return measurements;
}
export async function verifyModInfoUI({
  page,
  output,
  checks,
  onRenamed,
  onInfoSaved,
}) {
  const dialog = page.getByRole("dialog", { name: "模组信息", exact: true });
  await verifyCandidateDeleteConfirmation(page, dialog, output);
  checks.push(
    "删除确认在宽窄窗口的原点击处完整可见；双击和长按 Enter 仅进入确认，Escape 与取消均返回触发按钮。",
  );
  await page.setViewportSize({ width: 1147, height: 852 });
  await page.evaluate(() => (document.documentElement.dataset.theme = "light"));
  await page.waitForTimeout(220);
  const name = dialog.getByLabel("候选名称", { exact: true });
  assert.ok(!(await name.inputValue()).endsWith(".png"));
  assert.equal(
    await dialog.locator(".mod-file-details").getAttribute("open"),
    null,
  );
  await dialog.locator(".mod-file-details > summary").click();
  assert.equal(
    await dialog.locator(".mod-file-details .resource-code").count(),
    2,
  );
  await dialog.locator(".mod-file-details > summary").click();
  const left = await dialog.locator(".mod-info-previews").boundingBox(),
    right = await dialog.locator(".mod-info-body").boundingBox();
  assert.ok(left && right && right.x > left.x + left.width);
  await name.fill("自由 / 夏日：搭配 🌙");
  await name.press("Enter");
  await dialog.getByText("名称已保存", { exact: true }).waitFor();
  if (onRenamed) await onRenamed("自由 / 夏日：搭配 🌙");
  const authorDetails = dialog.locator(".mod-credit-details").first();
  if (!(await authorDetails.evaluate((e) => e.open)))
    await authorDetails.locator("summary").click();
  for (let i = 1; i <= 2; i++) {
    if (!(await dialog.getByLabel(`作者链接 ${i}`, { exact: true }).count()))
      await dialog
        .getByRole("button", { name: "添加作者链接", exact: true })
        .click();
    await dialog
      .getByLabel(`作者链接 ${i}`, { exact: true })
      .fill(`https://example.com/author${i}`);
  }
  const artistDetails = dialog.locator(".mod-credit-details").nth(1);
  if (!(await artistDetails.evaluate((e) => e.open)))
    await artistDetails.locator("summary").click();
  await dialog.getByLabel("画师", { exact: true }).fill("独立画师");
  for (let i = 1; i <= 2; i++) {
    if (!(await dialog.getByLabel(`画师链接 ${i}`, { exact: true }).count()))
      await dialog
        .getByRole("button", { name: "添加画师链接", exact: true })
        .click();
    await dialog
      .getByLabel(`画师链接 ${i}`, { exact: true })
      .fill(`https://example.com/artist${i}`);
  }
  await dialog.getByRole("button", { name: "保存信息", exact: true }).click();
  if (onInfoSaved) await onInfoSaved();
  const official = dialog.getByRole("region", {
    name: "官方原图 图片预览",
    exact: true,
  });
  const candidate = dialog.getByRole("region", {
    name: "当前候选 图片预览",
    exact: true,
  });
  await candidate.scrollIntoViewIfNeeded();
  const box = await candidate.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -300);
  await page.waitForTimeout(80);
  assert.notEqual(
    await candidate.locator(".pan-zoom-scale").textContent(),
    "100%",
  );
  assert.equal(await official.locator(".pan-zoom-scale").textContent(), "100%");
  const transform = await candidate
    .locator(".pan-zoom-content")
    .getAttribute("style");
  await page.mouse.down();
  await page.mouse.move(
    box.x + box.width / 2 + 30,
    box.y + box.height / 2 + 20,
  );
  await page.mouse.up();
  assert.notEqual(
    await candidate.locator(".pan-zoom-content").getAttribute("style"),
    transform,
  );
  await candidate.dblclick();
  assert.equal(
    await candidate.locator(".pan-zoom-scale").textContent(),
    "100%",
  );
  await candidate.press("+");
  await dialog
    .getByRole("button", { name: "复位当前候选", exact: true })
    .click();
  assert.equal(
    await candidate.locator(".pan-zoom-scale").textContent(),
    "100%",
  );
  await dialog
    .getByRole("button", { name: "放大当前候选", exact: true })
    .click();
  const zoom = page.getByRole("dialog", { name: "当前候选", exact: true });
  await zoom.waitFor();
  await zoom.getByRole("button", { name: "关闭", exact: true }).click();
  await dialog.locator(".mod-info-body").evaluate((e) => (e.scrollTop = 0));
  await page.screenshot({
    path: path.join(output, "mod-info-comparison-light.png"),
  });
  await page.setViewportSize({ width: 800, height: 880 });
  await page.evaluate(() => (document.documentElement.dataset.theme = "dark"));
  await page.waitForTimeout(220);
  assert.ok(await dialog.evaluate((e) => e.scrollWidth <= e.clientWidth));
  await page.screenshot({
    path: path.join(output, "mod-info-comparison-narrow-dark.png"),
  });
  checks.push(
    "模组信息左侧独立缩放/平移/复位/放大对比，右侧紧凑编辑、折叠文件详情、无后缀 Enter 自由改名和作者/画师多链接",
  );
}
